// Telegram Bot MCP self-service installer.
// Vanilla JS, no dependencies, no persistence: tokens live only in the
// form fields and are sent to the Deployer per step. Progress items map
// to real /api/step backend calls (one step per request).
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  // 10 progress items -> 8 backend steps (deploy covers items 4 and 5).
  var ITEMS = [
    { step: "validate", label: "Validating Cloudflare connection" },
    { step: "database", label: "Creating / finding D1 database" },
    { step: "release", label: "Downloading latest stable release" },
    { step: "deploy", label: "Creating Worker version" },
    { step: "deploy", label: "Deploying Worker" },
    { step: "secrets", label: "Configuring secrets and bindings" },
    { step: "cron", label: "Configuring Cron Triggers" },
    { step: "webhook", label: "Registering Telegram webhook" },
    { step: "verify", label: "Verifying deployment" },
    { step: null, label: "Done" },
  ];
  var STEP_ORDER = ["validate", "database", "release", "deploy",
    "secrets", "cron", "webhook", "verify"];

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
      errors.push("Cloudflare Account ID must be 32 hex characters.");
    }
    if (cfg.cloudflareApiToken.length < 10) {
      errors.push("Cloudflare API token is required.");
    }
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(cfg.workerName)) {
      errors.push("Worker name must be lowercase letters, digits and hyphens.");
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(cfg.databaseName)) {
      errors.push("Database name is invalid.");
    }
    if ((mode() === "install" || cfg.telegramBotToken) &&
        !/^\d+:[A-Za-z0-9_-]{30,}$/.test(cfg.telegramBotToken)) {
      errors.push("Telegram Bot Token format is invalid.");
    }
    if (cfg.webhookSecret && !/^[A-Za-z0-9_-]{1,256}$/.test(cfg.webhookSecret)) {
      errors.push("Webhook secret must use A–Z a–z 0–9 _ - only.");
    }
    if (cfg.adminId && !/^-?\d{1,20}$/.test(cfg.adminId)) {
      errors.push("Admin ID must be numeric.");
    }
    if (!/^https:\/\//.test(deployerBase())) {
      errors.push("Deployer URL must be an https URL.");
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
      if (status === "skipped") li.textContent += " (skipped)";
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
        : "Deployer request failed (HTTP " + response.status + ").";
      throw new Error(message);
    }
    state = body.state || state;
    results[step] = body.result || {};
    return body.result;
  }

  function setBusy(busy) {
    ["installBtn", "validateBtn", "retryBtn"].forEach(function (id) {
      $(id).disabled = busy;
    });
    document.querySelectorAll("input").forEach(function (input) {
      input.disabled = busy;
    });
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
        var result = await callStep(step);
        statusByStep[step] = result && result.skipped ? "skipped" : "done";
        renderProgress(statusByStep);
      }
      statusByStep.done = "done";
      renderProgress(statusByStep);
      failedStep = null;
      showDone();
    } catch (error) {
      failedStep = STEP_ORDER.find(function (step) {
        return statusByStep[step] === "active";
      }) || startStep;
      statusByStep[failedStep] = "failed";
      renderProgress(statusByStep);
      var box = $("installError");
      box.textContent = "Step \"" + failedStep + "\" failed: " + error.message;
      box.hidden = false;
      $("retryBtn").hidden = false;
    } finally {
      setBusy(false);
    }
  }

  function copyButton(value) {
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
    button.addEventListener("click", function () {
      navigator.clipboard.writeText(value).then(function () {
        button.textContent = "Copied ✓";
        setTimeout(function () { button.textContent = "Copy"; }, 1500);
      });
    });
    return button;
  }

  function showDone() {
    var workerUrl = state.workerUrl || "";
    var version = state.version || (results.deploy || {}).version || "";
    var webhook = results.webhook && results.webhook.skipped
      ? "Preserved (adopt)"
      : (results.verify && results.verify.webhook
        ? (results.verify.webhook.matches ? "Registered ✓" : "Mismatch ⚠")
        : "Registered ✓");
    var rows = [
      ["Worker URL", workerUrl, true],
      ["MCP endpoint", workerUrl ? workerUrl + "/mcp" : "", true],
      ["Worker name", $("workerName").value.trim(), false],
      ["Database name", $("databaseName").value.trim(), false],
      ["Installed version", version, true],
      ["Telegram webhook", webhook, false],
      ["Mode", mode() === "adopt" ? "Adopted existing installation" : "New installation", false],
    ];
    if (generatedSecret) {
      rows.push(["Generated webhook secret", $("webhookSecret").value, true]);
    }
    var dl = $("doneList");
    dl.innerHTML = "";
    rows.forEach(function (row) {
      var dt = document.createElement("dt");
      dt.textContent = row[0];
      var dd = document.createElement("dd");
      if (row[0] === "Worker URL" && row[1]) {
        var link = document.createElement("a");
        link.href = row[1];
        link.textContent = row[1];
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
  }

  document.querySelectorAll("[data-toggle]").forEach(function (button) {
    button.addEventListener("click", function () {
      var input = $(button.getAttribute("data-toggle"));
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      button.textContent = show ? "Hide" : "Show";
    });
  });

  $("generateSecretBtn").addEventListener("click", function () {
    $("webhookSecret").value = generateSecret();
    $("webhookSecret").type = "text";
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
    out.textContent = "Validating…";
    try {
      var result = await callStep("validate");
      results.validate = result;
      out.textContent = "Connected ✓" +
        (result.accountName ? " Account: " + result.accountName + "." : "") +
        (result.bot && result.bot.username
          ? " Bot: @" + result.bot.username + "." : "") +
        (result.existingWorker
          ? " Existing Worker found with bindings: " +
            result.existingWorker.bindingNames.join(", ") + "." : "");
      out.className = "status ok";
    } catch (error) {
      out.textContent = "Validation failed: " + error.message;
      out.className = "status";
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
    runFrom("validate");
  });

  $("retryBtn").addEventListener("click", function () {
    if (failedStep) runFrom(failedStep);
  });

  document.querySelectorAll('input[name="mode"]').forEach(function (radio) {
    radio.addEventListener("change", function () {
      $("installBtn").textContent =
        mode() === "adopt" ? "Adopt existing installation" : "Deploy";
      $("botTokenOpt").textContent = mode() === "adopt"
        ? "(optional in adopt mode)"
        : "(from @BotFather)";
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
        ? "Deployer online ✓" +
          (release && release.ok
            ? " Latest stable release: v" + release.version + "."
            : " Latest release lookup unavailable.")
        : "Deployer did not report healthy.";
      if (health && health.ok) out.className = "status ok";
    } catch (error) {
      out.textContent = "Deployer unreachable from here (" +
        deployerBase() + "). Check the Advanced → Deployer URL.";
    }
  })();
})();
