// Telegram Bot MCP self-service installer (Persian RTL UI).
// Vanilla JS, no dependencies, no storage of any kind: tokens and the
// auto-detected Cloudflare account id live only in page memory and are sent
// to the Deployer per step. Terminal lines map to real /api/step backend
// calls (one step per request).
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var DEPLOYER_URL = (window.DEPLOYER_URL ||
    "https://telegram-bot-mcp-deployer.mhdlab.workers.dev")
    .replace(/\/+$/, "");

  var STEP_ORDER = ["validate", "database", "release", "deploy",
    "secrets", "cron", "webhook", "verify"];
  // Hardcoded deployment identity: no settings UI, fully automatic.
  var WORKER_NAME = "telegram-bot-mcp";
  var DATABASE_NAME = "telegram-bot-mcp";
  var STEP_LABEL = {
    validate: "بررسی اتصال Cloudflare و تلگرام",
    database: "ساخت / پیدا کردن دیتابیس D1",
    release: "دانلود آخرین ریلیز پایدار",
    deploy: "ساخت و دیپلوی نسخهٔ Worker",
    secrets: "تنظیم Secretها و بایندینگ‌ها",
    cron: "تنظیم Cron Triggerها",
    webhook: "ثبت Webhook تلگرام",
    verify: "بررسی نهایی دیپلوی",
    delete: "حذف Worker و دیتابیس موجود",
  };

  var state = {};
  var results = {};
  var failedStep = null;
  var generatedSecret = false;
  // Auto-detected from the token; never displayed, never stored.
  var accountId = "";
  var accountForToken = "";
  // Existing-installation decision for this run: null (not asked yet),
  // "force" (overwrite, keep D1) or "delete" (delete, then fresh).
  var existingChoice = null;
  var deleteArmed = false;
  var deleteAllowed = true;
  var forceAllowed = true;

  function config() {
    return {
      cloudflareApiToken: $("cfToken").value.trim(),
      cloudflareAccountId: accountId,
      telegramBotToken: $("botToken").value.trim(),
      adminId: $("adminId").value.trim() || null,
      webhookSecret: $("webhookSecret").value.trim(),
      workerName: WORKER_NAME,
      databaseName: DATABASE_NAME,
      autoUpdate: true,
    };
  }

  function validateClient(cfg) {
    var errors = [];
    if (cfg.cloudflareApiToken.length < 10) {
      errors.push("Cloudflare API Token لازم است.");
    }
    if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(cfg.telegramBotToken)) {
      errors.push("قالب Telegram Bot Token معتبر نیست.");
    }
    if (cfg.webhookSecret && !/^[A-Za-z0-9_-]{1,256}$/.test(cfg.webhookSecret)) {
      errors.push("Webhook Secret فقط A–Z a–z 0–9 _ - می‌تواند باشد.");
    }
    if (cfg.adminId && !/^-?\d{1,20}$/.test(cfg.adminId)) {
      errors.push("شناسهٔ ادمین باید عددی باشد.");
    }
    return errors;
  }

  function generateSecret() {
    var bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
    var out = "";
    bytes.forEach(function (b) { out += alphabet[b % alphabet.length]; });
    return out;
  }

  // ---------------------------------------------------------- terminal log
  function logLine(message, isError) {
    var div = document.createElement("div");
    div.className = "line" + (isError ? " err" : "");
    div.textContent = message;
    $("termLog").appendChild(div);
    $("termLog").scrollTop = $("termLog").scrollHeight;
  }
  function clearLog() {
    $("termLog").innerHTML = "";
  }

  // ------------------------------------------- automatic account detection
  // The user only pastes a token; the account is resolved silently. A
  // select appears only when the token reaches several accounts.
  async function ensureAccount() {
    var token = $("cfToken").value.trim();
    if (accountId && accountForToken === token) return;
    accountId = "";
    $("accountSelectWrap").hidden = true;
    var response = await fetch(DEPLOYER_URL + "/api/accounts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cloudflareApiToken: token }),
    });
    var body = await response.json().catch(function () { return null; });
    if (!body || body.ok !== true) {
      throw new Error("توکن Cloudflare معتبر نیست یا دسترسی کافی ندارد: " +
        (body && body.error ? body.error.message
          : "درخواست ناموفق بود (HTTP " + response.status + ")."));
    }
    var accounts = body.accounts || [];
    if (!accounts.length) {
      throw new Error("این توکن به هیچ اکانت Cloudflare دسترسی ندارد؛ " +
        "دسترسی‌های توکن را بررسی کنید.");
    }
    accountForToken = token;
    if (accounts.length === 1) {
      accountId = accounts[0].id;
      $("accountResult").textContent = "";
      return;
    }
    var select = $("accountSelect");
    select.innerHTML = "";
    accounts.forEach(function (account, index) {
      var option = document.createElement("option");
      option.value = account.id;
      option.textContent = account.name || ("اکانت " + (index + 1));
      select.appendChild(option);
    });
    $("accountSelectWrap").hidden = false;
    $("accountResult").textContent =
      "اکانت مقصد را انتخاب کنید و دوباره تلاش کنید.";
    throw new Error("این توکن به چند اکانت دسترسی دارد؛ " +
      "اکانت مقصد را از فهرست بخش ۱ انتخاب کنید.");
  }
  $("accountSelect").addEventListener("change", function () {
    accountId = $("accountSelect").value;
    $("accountResult").textContent = "";
  });
  $("cfToken").addEventListener("input", function () {
    if ($("cfToken").value.trim() !== accountForToken) {
      accountId = "";
      $("accountSelectWrap").hidden = true;
      $("accountResult").textContent = "";
    }
  });

  async function callStep(step) {
    var response = await fetch(DEPLOYER_URL + "/api/step", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        step: step, mode: "install", config: config(), state: state,
      }),
    });
    var body = await response.json().catch(function () { return null; });
    if (!body || body.ok !== true) {
      throw new Error(body && body.error
        ? body.error.message
        : "درخواست به Deployer ناموفق بود (HTTP " + response.status + ").");
    }
    state = body.state || state;
    results[step] = body.result || {};
    return body.result;
  }

  function setBusy(busy) {
    ["installBtn", "retryBtn", "forceBtn", "deleteBtn",
      "cancelWarnBtn"].forEach(function (id) {
      $(id).disabled = busy ||
        (id === "deleteBtn" && !deleteAllowed) ||
        (id === "forceBtn" && !forceAllowed);
    });
    document.querySelectorAll("input, select").forEach(function (input) {
      input.disabled = busy;
    });
  }

  async function runFrom(startStep) {
    $("installError").hidden = true;
    $("retryBtn").hidden = true;
    setBusy(true);
    var current = startStep;
    try {
      var startIndex = STEP_ORDER.indexOf(startStep);
      for (var i = startIndex; i < STEP_ORDER.length; i += 1) {
        current = STEP_ORDER[i];
        logLine(STEP_LABEL[current] + " …");
        var result = await callStep(current);
        logLine(STEP_LABEL[current] +
          (result && result.skipped ? " — رد شد (حفظ شد)" : " — انجام شد ✓"));
        if (current === "validate" && !existingChoice &&
            (result.existingWorker || result.existingDatabase)) {
          showWarning(result);
          return;
        }
      }
      logLine("دیپلوی کامل شد ✓");
      failedStep = null;
      showDone();
    } catch (error) {
      failedStep = current;
      logLine("قدم «" + STEP_LABEL[current] + "» ناموفق بود: " +
        error.message, true);
      var box = $("installError");
      box.textContent = "قدم «" + STEP_LABEL[current] +
        "» ناموفق بود: " + error.message;
      box.hidden = false;
      $("retryBtn").hidden = false;
    } finally {
      setBusy(false);
    }
  }

  function showWarning(result) {
    var found = [];
    var database = result.existingDatabase || null;
    if (result.existingWorker) {
      found.push("Worker «" + WORKER_NAME + "»");
    }
    if (database) {
      found.push("D1 «" + database.name + "»" +
        (database.boundToWorker ? " (متصل به همین Worker)" : " (اتصال آن به این Worker تأیید نشده)"));
    }
    if (result.databaseNameConflict) {
      found.push("یک D1 هم‌نام دیگر با شناسهٔ " +
        result.databaseNameConflict.databaseId);
    }
    forceAllowed = !result.existingWorker ||
      Boolean(result.existingWorker.databaseId);
    deleteAllowed = !(
      (result.existingWorker && database && !database.boundToWorker) ||
      result.databaseNameConflict
    );
    var warning = "هشدار: در این اکانت " + found.join(" و ") +
      " وجود دارد. هنوز هیچ‌چیز تغییر نکرده است. فورس دیپلوی از D1 واقعاً متصل به Worker استفاده می‌کند و داده‌های آن را نگه می‌دارد.";
    if (!forceAllowed) {
      warning += " این Worker اتصال D1 قابل‌تأییدی ندارد؛ فورس دیپلوی تا زمان اصلاح اتصال غیرفعال است.";
    }
    if (!result.existingWorker && database && !database.boundToWorker) {
      warning += " این D1 فعلاً به Worker هدف متصل نیست؛ پیش از استفاده، Deployer بررسی می‌کند که Worker دیگری از آن استفاده نکند.";
    }
    if (deleteAllowed) {
      warning += " حذف و نصب تازه فقط پس از تأیید دومرحله‌ای انجام می‌شود و در سرور هم بررسی خواهد شد که D1 به Worker دیگری متصل نباشد.";
    } else {
      warning += " برای جلوگیری از حذف دیتابیس نامرتبط، گزینهٔ حذف غیرفعال است؛ ابتدا اتصال D1 را در Cloudflare بررسی کنید.";
    }
    $("warnText").textContent = warning;
    deleteArmed = false;
    $("deleteBtn").textContent = "حذف و نصب تازه";
    $("deleteBtn").classList.remove("armed");
    $("deleteBtn").disabled = !deleteAllowed;
    $("forceBtn").disabled = !forceAllowed;
    $("warnPanel").hidden = false;
    $("warnPanel").scrollIntoView({ behavior: "smooth" });
    logLine("نصب موجود پیدا شد؛ منتظر تصمیم شما (فورس / حذف / لغو)…", true);
  }

  async function deleteThenInstall() {
    $("warnPanel").hidden = true;
    setBusy(true);
    try {
      logLine(STEP_LABEL.delete + " …");
      await callStep("delete");
      logLine(STEP_LABEL.delete + " — انجام شد ✓");
    } catch (error) {
      failedStep = "delete";
      logLine("قدم «" + STEP_LABEL.delete + "» ناموفق بود: " +
        error.message, true);
      var box = $("installError");
      box.textContent = "حذف نصب موجود ناموفق بود: " + error.message;
      box.hidden = false;
      $("retryBtn").hidden = false;
      setBusy(false);
      return;
    }
    setBusy(false);
    runFrom("database");
  }

  function copyButton(value, label) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "ghost";
    button.textContent = label || "کپی";
    button.addEventListener("click", function () {
      navigator.clipboard.writeText(value).then(function () {
        button.textContent = "کپی شد ✓";
        setTimeout(function () { button.textContent = label || "کپی"; }, 1500);
      });
    });
    return button;
  }

  function showDone() {
    var workerUrl = state.workerUrl || "";
    var mcpUrl = workerUrl ? workerUrl + "/mcp" : "";
    var username = results.validate && results.validate.bot
      ? results.validate.bot.username : null;
    var version = state.version || (results.deploy || {}).version || "";
    var webhook = (results.verify && results.verify.webhook
        ? (results.verify.webhook.matches ? "ثبت شد ✓" : "عدم تطابق ⚠")
        : "ثبت شد ✓");

    var links = $("doneLinks");
    links.innerHTML = "";
    if (mcpUrl) {
      var mcpLabel = document.createElement("p");
      mcpLabel.innerHTML = "<strong>نشانی سرور MCP</strong> " +
        "(همین را در کلاینت MCP وارد کنید):";
      var mcpRow = document.createElement("div");
      mcpRow.className = "done-link";
      var mcpCode = document.createElement("code");
      mcpCode.textContent = mcpUrl;
      mcpRow.appendChild(mcpCode);
      mcpRow.appendChild(copyButton(mcpUrl, "کپی لینک MCP"));
      links.appendChild(mcpLabel);
      links.appendChild(mcpRow);
    }
    var botP = document.createElement("p");
    if (username) {
      botP.appendChild(document.createTextNode("ربات شما: "));
      var botLink = document.createElement("a");
      botLink.href = "https://t.me/" + username;
      botLink.target = "_blank";
      botLink.rel = "noopener";
      botLink.textContent = "@" + username;
      botP.appendChild(botLink);
    } else {
      botP.textContent = "ربات را در تلگرام باز کنید" +
        (workerUrl ? " (نشانی Worker: " + workerUrl + ")" : "") + ".";
    }
    links.appendChild(botP);

    var databaseVerification = results.verify && results.verify.database
      ? results.verify.database : null;
    var databaseStatus = databaseVerification && databaseVerification.verified
      ? "Migration " + databaseVerification.applied + "/" +
        databaseVerification.schema + " تأیید شد ✓"
      : "بررسی D1 انجام نشد ⚠";
    var rows = [
      ["نام Worker", WORKER_NAME, false],
      ["نام دیتابیس", (results.database || {}).databaseName || DATABASE_NAME, false],
      ["وضعیت D1 و Migration", databaseStatus, false],
      ["نسخهٔ نصب‌شده", version, true],
      ["Webhook تلگرام", webhook, false],
    ];
    if (generatedSecret) {
      rows.push(["Webhook Secret ساخته‌شده", $("webhookSecret").value, true]);
    }
    var dl = $("doneList");
    dl.innerHTML = "";
    rows.push(["شناسهٔ D1", (results.database || {}).databaseId || "", true]);
    rows.forEach(function (row) {
      var dt = document.createElement("dt");
      dt.textContent = row[0];
      var dd = document.createElement("dd");
      dd.textContent = row[1];
      if (row[2] && row[1]) dd.appendChild(copyButton(row[1]));
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    $("doneCard").hidden = false;
    $("doneCard").scrollIntoView({ behavior: "smooth" });
  }

  // ----------------------------------------------------------------- misc
  document.querySelectorAll("[data-toggle]").forEach(function (button) {
    button.addEventListener("click", function () {
      var input = $(button.getAttribute("data-toggle"));
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      button.textContent = show ? "مخفی" : "نمایش";
    });
  });

  $("generateSecretBtn").addEventListener("click", function () {
    $("webhookSecret").value = generateSecret();
    generatedSecret = true;
  });
  $("copySecretBtn").addEventListener("click", function () {
    if ($("webhookSecret").value) {
      navigator.clipboard.writeText($("webhookSecret").value);
    }
  });

  $("installBtn").addEventListener("click", async function () {
    if (!$("webhookSecret").value.trim()) {
      $("webhookSecret").value = generateSecret();
      generatedSecret = true;
    }
    var errors = validateClient(config());
    var box = $("installError");
    if (errors.length) {
      box.textContent = errors.join(" ");
      box.hidden = false;
      return;
    }
    box.hidden = true;
    state = {};
    results = {};
    existingChoice = null;
    deleteArmed = false;
    deleteAllowed = true;
    forceAllowed = true;
    $("warnPanel").hidden = true;
    $("doneCard").hidden = true;
    clearLog();
    logLine("شروع دیپلوی خودکار…");
    setBusy(true);
    try {
      await ensureAccount();
    } catch (error) {
      logLine(error.message, true);
      box.textContent = error.message;
      box.hidden = false;
      setBusy(false);
      return;
    }
    setBusy(false);
    runFrom("validate");
  });

  $("retryBtn").addEventListener("click", function () {
    if (failedStep === "delete") deleteThenInstall();
    else if (failedStep) runFrom(failedStep);
  });

  $("forceBtn").addEventListener("click", function () {
    existingChoice = "force";
    $("warnPanel").hidden = true;
    logLine("فورس دیپلوی انتخاب شد؛ دیتابیس موجود حفظ می‌شود.");
    runFrom("database");
  });

  $("deleteBtn").addEventListener("click", function () {
    if (!deleteAllowed) {
      $("installError").textContent =
        "ارتباط دیتابیس با Worker هدف تأیید نشده است؛ برای جلوگیری از حذف اشتباه، عملیات متوقف شد.";
      $("installError").hidden = false;
      return;
    }
    if (!deleteArmed) {
      deleteArmed = true;
      $("deleteBtn").textContent =
        "تأیید حذف Worker و دیتابیس؟ (برگشت ندارد)";
      $("deleteBtn").classList.add("armed");
      return;
    }
    existingChoice = "delete";
    deleteThenInstall();
  });

  $("cancelWarnBtn").addEventListener("click", function () {
    $("warnPanel").hidden = true;
    logLine("نصب لغو شد؛ هیچ‌چیز تغییر نکرد.");
  });

  // Best-effort Deployer status; failure warns but never blocks the form.
  (async function () {
    var out = $("deployerStatus");
    try {
      var health = await fetch(DEPLOYER_URL + "/health")
        .then(function (r) { return r.json(); });
      var release = await fetch(DEPLOYER_URL + "/api/release")
        .then(function (r) { return r.json(); })
        .catch(function () { return null; });
      out.textContent = health && health.ok
        ? "Deployer آنلاین است ✓" +
          (release && release.ok
            ? " آخرین ریلیز پایدار: v" + release.version + "."
            : " بررسی آخرین ریلیز در دسترس نیست.")
        : "Deployer پاسخ سالم نداد.";
      if (health && health.ok) out.className = "status ok";
    } catch (error) {
      out.textContent = "Deployer از اینجا در دسترس نیست.";
    }
  })();
})();
