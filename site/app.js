// Telegram Bot MCP self-service installer (Persian RTL UI).
// Vanilla JS, no dependencies. Tokens live only in the form fields and are
// sent to the Deployer per step; they are never persisted. The only
// localStorage entry is deployment history (worker name/url/version/mode/
// date) — never tokens, secrets or the account id. Progress items and the
// terminal log map to real /api/step backend calls (one step per request).
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var HISTORY_KEY = "telegram-bot-mcp-deploys-v1";

  // 10 progress items -> 8 backend steps (deploy covers items 4 and 5).
  var ITEMS = [
    { step: "validate", label: "بررسی اتصال Cloudflare" },
    { step: "database", label: "ساخت / پیدا کردن دیتابیس D1" },
    { step: "release", label: "دانلود آخرین ریلیز پایدار" },
    { step: "deploy", label: "ساخت نسخهٔ Worker" },
    { step: "deploy", label: "دیپلوی Worker" },
    { step: "secrets", label: "تنظیم Secretها و بایندینگ‌ها" },
    { step: "cron", label: "تنظیم Cron Triggerها" },
    { step: "webhook", label: "ثبت Webhook تلگرام" },
    { step: "verify", label: "بررسی نهایی دیپلوی" },
    { step: null, label: "تمام شد" },
  ];
  var STEP_ORDER = ["validate", "database", "release", "deploy",
    "secrets", "cron", "webhook", "verify"];
  var STEP_LABEL = {};
  ITEMS.forEach(function (item) {
    if (item.step && !STEP_LABEL[item.step]) STEP_LABEL[item.step] = item.label;
  });

  var state = {};
  var results = {};
  var failedStep = null;
  var generatedSecret = false;

  $("deployerUrl").value = window.DEPLOYER_URL || "";

  function mode() {
    return document.querySelector('input[name="mode"]:checked').value;
  }
  function deployerBase() {
    return $("deployerUrl").value.trim().replace(/\/+$/, "");
  }
  function config() {
    return {
      cloudflareApiToken: $("cfToken").value.trim(),
      cloudflareAccountId: $("cfAccount").value.trim(),
      telegramBotToken: $("botToken").value.trim(),
      adminId: $("adminId").value.trim() || null,
      webhookSecret: $("webhookSecret").value.trim(),
      workerName: $("workerName").value.trim(),
      databaseName: $("databaseName").value.trim(),
      autoUpdate: $("autoUpdate").checked,
    };
  }

  function validateClient(cfg) {
    var errors = [];
    if (!/^[0-9a-f]{32}$/i.test(cfg.cloudflareAccountId)) {
      errors.push("Account ID باید ۳۲ نویسهٔ هگز باشد.");
    }
    if (cfg.cloudflareApiToken.length < 10) {
      errors.push("Cloudflare API Token لازم است.");
    }
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(cfg.workerName)) {
      errors.push("نام Worker فقط حروف کوچک، عدد و خط تیره می‌تواند باشد.");
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(cfg.databaseName)) {
      errors.push("نام دیتابیس معتبر نیست.");
    }
    if ((mode() === "install" || cfg.telegramBotToken) &&
        !/^\d+:[A-Za-z0-9_-]{30,}$/.test(cfg.telegramBotToken)) {
      errors.push("قالب Telegram Bot Token معتبر نیست.");
    }
    if (cfg.webhookSecret && !/^[A-Za-z0-9_-]{1,256}$/.test(cfg.webhookSecret)) {
      errors.push("Webhook Secret فقط A–Z a–z 0–9 _ - می‌تواند باشد.");
    }
    if (cfg.adminId && !/^-?\d{1,20}$/.test(cfg.adminId)) {
      errors.push("شناسهٔ ادمین باید عددی باشد.");
    }
    if (!/^https:\/\//.test(deployerBase())) {
      errors.push("Deployer URL باید نشانی https باشد.");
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
    var term = $("term");
    term.hidden = false;
    var div = document.createElement("div");
    div.className = "line" + (isError ? " err" : "");
    div.textContent = message;
    $("termLog").appendChild(div);
    $("termLog").scrollTop = $("termLog").scrollHeight;
  }
  function clearLog() {
    $("termLog").innerHTML = "";
    $("term").hidden = true;
  }

  function renderProgress(statusByStep) {
    var list = $("progress");
    list.innerHTML = "";
    ITEMS.forEach(function (item) {
      var li = document.createElement("li");
      li.textContent = item.label;
      var status = item.step ? statusByStep[item.step] : statusByStep.done;
      if (status) li.className = status;
      if (status === "done") li.textContent += " ✓";
      if (status === "active") li.textContent += " …";
      if (status === "skipped") li.textContent += " (رد شد)";
      if (status === "failed") li.textContent += " ✗";
      list.appendChild(li);
    });
  }
  renderProgress({});

  async function callStep(step) {
    var response = await fetch(deployerBase() + "/api/step", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        step: step, mode: mode(), config: config(), state: state,
      }),
    });
    var body = await response.json().catch(function () { return null; });
    if (!body || body.ok !== true) {
      var message = body && body.error
        ? body.error.message
        : "درخواست به Deployer ناموفق بود (HTTP " + response.status + ").";
      throw new Error(message);
    }
    state = body.state || state;
    results[step] = body.result || {};
    return body.result;
  }

  function setBusy(busy) {
    ["installBtn", "validateBtn", "retryBtn", "accountBtn"].forEach(function (id) {
      $(id).disabled = busy;
    });
    document.querySelectorAll("input, select").forEach(function (input) {
      input.disabled = busy;
    });
    if (!busy) syncAccountButton();
  }

  async function runFrom(startStep) {
    var statusByStep = {};
    STEP_ORDER.forEach(function (step) {
      if (results[step]) statusByStep[step] = "done";
    });
    $("installError").hidden = true;
    $("retryBtn").hidden = true;
    setBusy(true);
    try {
      var startIndex = STEP_ORDER.indexOf(startStep);
      for (var i = startIndex; i < STEP_ORDER.length; i += 1) {
        var step = STEP_ORDER[i];
        statusByStep[step] = "active";
        renderProgress(statusByStep);
        logLine(STEP_LABEL[step] + " …");
        var result = await callStep(step);
        statusByStep[step] = result && result.skipped ? "skipped" : "done";
        renderProgress(statusByStep);
        logLine(STEP_LABEL[step] +
          (result && result.skipped ? " — رد شد (حفظ شد)" : " — انجام شد ✓"));
      }
      statusByStep.done = "done";
      renderProgress(statusByStep);
      logLine("دیپلوی کامل شد ✓");
      failedStep = null;
      showDone();
    } catch (error) {
      failedStep = STEP_ORDER.find(function (step) {
        return statusByStep[step] === "active";
      }) || startStep;
      statusByStep[failedStep] = "failed";
      renderProgress(statusByStep);
      logLine("قدم «" + STEP_LABEL[failedStep] + "» ناموفق بود: " +
        error.message, true);
      var box = $("installError");
      box.textContent = "قدم «" + STEP_LABEL[failedStep] +
        "» ناموفق بود: " + error.message;
      box.hidden = false;
      $("retryBtn").hidden = false;
    } finally {
      setBusy(false);
    }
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

  // --------------------------------------------------------------- history
  // Only non-secret deployment facts are stored: worker name/url, version,
  // mode and date. Never tokens, secrets or the account id.
  function loadHistory() {
    try {
      var list = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (error) {
      return [];
    }
  }
  function saveHistory(entry) {
    var list = loadHistory().filter(function (item) {
      return item.workerUrl !== entry.workerUrl;
    });
    list.unshift(entry);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 40)));
    } catch (error) { /* history is best-effort */ }
    renderHistory();
  }
  function renderHistory() {
    var wrap = $("historyList");
    var list = loadHistory();
    wrap.innerHTML = "";
    if (!list.length) {
      var empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "هنوز دیپلویی در این مرورگر ثبت نشده است.";
      wrap.appendChild(empty);
      return;
    }
    list.forEach(function (entry) {
      var card = document.createElement("div");
      card.className = "card";
      var top = document.createElement("div");
      top.className = "top";
      var left = document.createElement("div");
      var name = document.createElement("div");
      name.className = "name";
      name.textContent = entry.workerName || "worker";
      var meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = (entry.mode === "adopt" ? "پذیرش نصب موجود" : "نصب جدید") +
        (entry.version ? " · نسخهٔ " + entry.version : "");
      left.appendChild(name);
      left.appendChild(meta);
      var time = document.createElement("div");
      time.className = "time";
      time.textContent = entry.date
        ? new Date(entry.date).toLocaleString("fa-IR",
            { dateStyle: "short", timeStyle: "short" })
        : "";
      top.appendChild(left);
      top.appendChild(time);
      card.appendChild(top);

      var linkRow = document.createElement("div");
      linkRow.className = "link-row";
      var code = document.createElement("code");
      code.textContent = entry.workerUrl || "";
      code.title = entry.workerUrl || "";
      linkRow.appendChild(code);
      if (entry.workerUrl) linkRow.appendChild(copyButton(entry.workerUrl, "کپی لینک"));
      card.appendChild(linkRow);

      var actions = document.createElement("div");
      actions.className = "actions";
      if (entry.workerUrl) {
        var health = document.createElement("button");
        health.type = "button";
        health.className = "btn ok";
        health.textContent = "تست سلامت";
        health.addEventListener("click", function () {
          window.open(entry.workerUrl + "/health", "_blank", "noopener");
        });
        actions.appendChild(health);
        var open = document.createElement("button");
        open.type = "button";
        open.className = "btn ghost sm";
        open.textContent = "باز کردن Worker";
        open.addEventListener("click", function () {
          window.open(entry.workerUrl, "_blank", "noopener");
        });
        actions.appendChild(open);
      }
      card.appendChild(actions);
      wrap.appendChild(card);
    });
  }
  $("clearHistoryBtn").addEventListener("click", function () {
    if (!loadHistory().length) return;
    if (window.confirm("تاریخچهٔ دیپلوی این مرورگر پاک شود؟")) {
      localStorage.removeItem(HISTORY_KEY);
      renderHistory();
    }
  });
  renderHistory();

  function showDone() {
    var workerUrl = state.workerUrl || "";
    var version = state.version || (results.deploy || {}).version || "";
    var webhook = results.webhook && results.webhook.skipped
      ? "حفظ شد (adopt)"
      : (results.verify && results.verify.webhook
        ? (results.verify.webhook.matches ? "ثبت شد ✓" : "عدم تطابق ⚠")
        : "ثبت شد ✓");
    var rows = [
      ["نشانی Worker", workerUrl, true],
      ["نشانی MCP", workerUrl ? workerUrl + "/mcp" : "", true],
      ["نام Worker", $("workerName").value.trim(), false],
      ["نام دیتابیس", $("databaseName").value.trim(), false],
      ["نسخهٔ نصب‌شده", version, true],
      ["Webhook تلگرام", webhook, false],
      ["حالت", mode() === "adopt" ? "پذیرش نصب موجود" : "نصب جدید", false],
    ];
    if (generatedSecret) {
      rows.push(["Webhook Secret ساخته‌شده", $("webhookSecret").value, true]);
    }
    var dl = $("doneList");
    dl.innerHTML = "";
    rows.forEach(function (row) {
      var dt = document.createElement("dt");
      dt.textContent = row[0];
      var dd = document.createElement("dd");
      if (row[0] === "نشانی Worker" && row[1]) {
        var link = document.createElement("a");
        link.href = row[1];
        link.textContent = row[1];
        link.target = "_blank";
        link.rel = "noopener";
        dd.appendChild(link);
      } else {
        dd.textContent = row[1];
      }
      if (row[2] && row[1]) dd.appendChild(copyButton(row[1]));
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    $("doneCard").hidden = false;
    $("doneCard").scrollIntoView({ behavior: "smooth" });
    if (workerUrl) {
      saveHistory({
        workerName: $("workerName").value.trim(),
        workerUrl: workerUrl,
        version: version,
        mode: mode(),
        date: new Date().toISOString(),
      });
    }
  }

  // ------------------------------------------------------- account detect
  function syncAccountButton() {
    $("accountBtn").disabled = $("cfToken").value.trim().length < 10;
  }
  $("cfToken").addEventListener("input", syncAccountButton);
  syncAccountButton();

  $("accountBtn").addEventListener("click", async function () {
    var out = $("accountResult");
    var token = $("cfToken").value.trim();
    if (!/^https:\/\//.test(deployerBase())) {
      out.textContent = "Deployer URL باید نشانی https باشد.";
      out.className = "status";
      return;
    }
    $("accountBtn").disabled = true;
    out.textContent = "در حال دریافت اکانت‌ها از Cloudflare…";
    out.className = "status";
    try {
      var response = await fetch(deployerBase() + "/api/accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cloudflareApiToken: token }),
      });
      var body = await response.json().catch(function () { return null; });
      if (!body || body.ok !== true) {
        throw new Error(body && body.error
          ? body.error.message
          : "درخواست ناموفق بود (HTTP " + response.status + ").");
      }
      var accounts = body.accounts || [];
      if (!accounts.length) {
        out.textContent = "این توکن به هیچ اکانتی دسترسی ندارد؛ " +
          "دسترسی‌های توکن را بررسی کنید.";
        $("accountSelectWrap").hidden = true;
        return;
      }
      if (accounts.length === 1) {
        $("cfAccount").value = accounts[0].id;
        $("accountSelectWrap").hidden = true;
        out.textContent = "Account ID پیدا شد ✓" +
          (accounts[0].name ? " اکانت: " + accounts[0].name : "");
        out.className = "status ok";
        logLine("Account ID به‌صورت خودکار دریافت شد ✓");
        return;
      }
      var select = $("accountSelect");
      select.innerHTML = "";
      accounts.forEach(function (account) {
        var option = document.createElement("option");
        option.value = account.id;
        option.textContent = (account.name || "اکانت") + " — " + account.id;
        select.appendChild(option);
      });
      $("cfAccount").value = accounts[0].id;
      $("accountSelectWrap").hidden = false;
      out.textContent = accounts.length +
        " اکانت پیدا شد؛ اکانت مقصد را انتخاب کنید.";
      out.className = "status ok";
    } catch (error) {
      out.textContent = "دریافت Account ID ناموفق بود: " + error.message;
      out.className = "status";
      logLine("دریافت Account ID ناموفق بود: " + error.message, true);
    } finally {
      syncAccountButton();
    }
  });
  $("accountSelect").addEventListener("change", function () {
    $("cfAccount").value = $("accountSelect").value;
  });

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

  $("validateBtn").addEventListener("click", async function () {
    var out = $("validateResult");
    var errors = validateClient(config());
    if (errors.length) {
      out.textContent = errors.join(" ");
      out.className = "status";
      return;
    }
    out.textContent = "در حال بررسی…";
    try {
      var result = await callStep("validate");
      results.validate = result;
      out.textContent = "متصل شد ✓" +
        (result.accountName ? " اکانت: " + result.accountName + "." : "") +
        (result.bot && result.bot.username
          ? " ربات: @" + result.bot.username + "." : "") +
        (result.existingWorker
          ? " Worker موجود با بایندینگ‌های " +
            result.existingWorker.bindingNames.join("، ") + " پیدا شد." : "");
      out.className = "status ok";
      logLine("اتصال Cloudflare و تلگرام تأیید شد ✓");
    } catch (error) {
      out.textContent = "بررسی اتصال ناموفق بود: " + error.message;
      out.className = "status";
      logLine("بررسی اتصال ناموفق بود: " + error.message, true);
    }
  });

  $("installBtn").addEventListener("click", function () {
    if (mode() === "install" && !$("webhookSecret").value.trim()) {
      $("webhookSecret").value = generateSecret();
      generatedSecret = true;
    }
    var errors = validateClient(config());
    if (errors.length) {
      var box = $("installError");
      box.textContent = errors.join(" ");
      box.hidden = false;
      return;
    }
    state = {};
    results = {};
    $("doneCard").hidden = true;
    clearLog();
    logLine(mode() === "adopt"
      ? "شروع پذیرش نصب موجود…"
      : "شروع دیپلوی جدید…");
    runFrom("validate");
  });

  $("retryBtn").addEventListener("click", function () {
    if (failedStep) runFrom(failedStep);
  });

  document.querySelectorAll('input[name="mode"]').forEach(function (radio) {
    radio.addEventListener("change", function () {
      $("installBtn").textContent =
        mode() === "adopt" ? "پذیرش نصب موجود" : "شروع دیپلوی";
      $("botTokenOpt").textContent = mode() === "adopt"
        ? "(در حالت adopt اختیاری است)"
        : "(از @BotFather)";
    });
  });

  // Best-effort Deployer status; failure warns but never blocks the form.
  (async function () {
    var out = $("deployerStatus");
    try {
      var health = await fetch(deployerBase() + "/health")
        .then(function (r) { return r.json(); });
      var release = await fetch(deployerBase() + "/api/release")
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
      out.textContent = "Deployer از اینجا در دسترس نیست (" +
        deployerBase() + "). نشانی بخش «پیشرفته» را بررسی کنید.";
    }
  })();
})();
