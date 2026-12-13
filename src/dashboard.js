// Owner dashboard: real service state only. Bot identity and webhook
// status come from the live Bot API; clients, grants, observed chats,
// updates, and audit events come from D1. No token or secret is rendered.
// Every mutation is a CSRF + Origin-checked POST handled in index.js.
import { escapeHtml } from "./http.js";
import { page } from "./panel.js";
import { listAuditEvents, listChats, listClients, listGrants, listUpdates } from "./store.js";
import { telegramRequest } from "./telegram.js";

function section(title, inner) {
  return "<h2>" + escapeHtml(title) + "</h2>\n" + inner;
}

function actionForm(csrfToken, action, label, fields = "") {
  return (
    "<form method=\"post\" action=\"/dashboard/action\" style=\"display:inline\">" +
    "<input type=\"hidden\" name=\"csrf_token\" value=\"" + escapeHtml(csrfToken) + "\">" +
    "<input type=\"hidden\" name=\"action\" value=\"" + escapeHtml(action) + "\">" +
    fields +
    "<button type=\"submit\">" + escapeHtml(label) + "</button></form>"
  );
}

export async function dashboardPage(db, env, session) {
  const csrfToken = session.csrf_token;
  const fetchFn = env.__telegramFetch ?? fetch;
  let botStatus = "<p>Bot identity is unavailable (Telegram request failed or the bot token is not configured).</p>";
  let webhookStatus = "<p>Webhook status is unavailable.</p>";
  if (env.TELEGRAM_BOT_TOKEN) {
    const [meResult, webhookResult] = await Promise.allSettled([
      telegramRequest(env, "getMe", {}, fetchFn),
      telegramRequest(env, "getWebhookInfo", {}, fetchFn),
    ]);
    if (meResult.status === "fulfilled") {
      const me = meResult.value;
      botStatus = "<p>Bot: <strong>" + escapeHtml(me.first_name ?? "") + "</strong>" +
        (me.username ? " (@" + escapeHtml(me.username) + ")" : "") +
        " — ID <code>" + escapeHtml(String(me.id)) + "</code></p>";
    } else {
      botStatus = "<p>Bot identity could not be read from the Telegram API.</p>";
    }
    if (webhookResult.status === "fulfilled") {
      const info = webhookResult.value;
      webhookStatus = "<p>Webhook configured: " + (info.url ? "yes" : "no") +
        " — pending updates: " + escapeHtml(String(info.pending_update_count ?? 0)) + "</p>" +
        (info.last_error_date
          ? "<p>Last webhook error: " + escapeHtml(new Date(info.last_error_date * 1000).toISOString()) + "</p>"
          : "");
    } else {
      webhookStatus = "<p>Webhook status could not be read from the Telegram API.</p>";
    }
  }

  const clients = await listClients(db, 100);
  const grants = await listGrants(db, 100);
  const chats = await listChats(db, 50);
  const updates = await listUpdates(db, 50);
  const audit = await listAuditEvents(db, 50);

  const clientRows = clients.length === 0
    ? "<p>No OAuth clients registered yet.</p>"
    : "<table><tr><th>Client ID</th><th>Name</th><th>Redirect URIs</th><th>Last used</th><th></th></tr>" +
      clients.map((c) => {
        let uris = [];
        try { uris = JSON.parse(c.redirect_uris); } catch { uris = []; }
        return "<tr><td><code>" + escapeHtml(c.client_id) + "</code></td><td>" +
          escapeHtml(c.display_name ?? "") + "</td><td>" +
          escapeHtml(uris.join(", ")) + "</td><td>" +
          escapeHtml(c.last_used_at ? new Date(c.last_used_at * 1000).toISOString() : "never") + "</td><td>" +
          actionForm(csrfToken, "revoke_client", "Revoke client",
            "<input type=\"hidden\" name=\"client_id\" value=\"" + escapeHtml(c.client_id) + "\">") +
          "</td></tr>";
      }).join("") + "</table>";

  const grantRows = grants.length === 0
    ? "<p>No OAuth grants yet.</p>"
    : "<table><tr><th>Grant</th><th>Client</th><th>Scopes</th><th>Consented</th><th>Status</th><th></th></tr>" +
      grants.map((g) => "<tr><td><code>" + escapeHtml(g.id) + "</code></td><td><code>" +
        escapeHtml(g.client_id) + "</code></td><td>" + escapeHtml(g.scopes) + "</td><td>" +
        escapeHtml(new Date(g.consented_at * 1000).toISOString()) + "</td><td>" +
        (g.revoked_at ? "revoked" : "active") + "</td><td>" +
        (g.revoked_at ? "" : actionForm(csrfToken, "revoke_grant", "Revoke",
          "<input type=\"hidden\" name=\"grant_id\" value=\"" + escapeHtml(g.id) + "\">")) +
        "</td></tr>").join("") + "</table>";

  const chatRows = chats.length === 0
    ? "<p>No chats observed yet. Chats appear here only after the bot receives a webhook update for them.</p>"
    : "<table><tr><th>Chat ID</th><th>Type</th><th>Title</th><th>Username</th><th>Source</th><th>Last seen</th></tr>" +
      chats.map((c) => "<tr><td><code>" + escapeHtml(c.chat_id) + "</code></td><td>" +
        escapeHtml(c.type ?? "") + "</td><td>" + escapeHtml(c.title ?? "") + "</td><td>" +
        escapeHtml(c.username ?? "") + "</td><td>" + escapeHtml(c.source) + "</td><td>" +
        escapeHtml(new Date(c.last_seen_at * 1000).toISOString()) + "</td></tr>").join("") + "</table>";

  const updateRows = updates.length === 0
    ? "<p>No Telegram updates received yet.</p>"
    : "<table><tr><th>Update ID</th><th>Type</th><th>Status</th><th>Chat</th><th>Received</th></tr>" +
      updates.map((u) => "<tr><td>" + escapeHtml(String(u.update_id)) + "</td><td>" +
        escapeHtml(u.update_type) + "</td><td>" + escapeHtml(u.status) + "</td><td>" +
        escapeHtml(u.chat_id ?? "") + "</td><td>" +
        escapeHtml(new Date(u.received_at * 1000).toISOString()) + "</td></tr>").join("") + "</table>";

  const auditRows = audit.length === 0
    ? "<p>No audit events yet.</p>"
    : "<table><tr><th>Time</th><th>Event</th><th>Actor</th><th>Outcome</th></tr>" +
      audit.map((a) => "<tr><td>" + escapeHtml(new Date(a.created_at * 1000).toISOString()) + "</td><td>" +
        escapeHtml(a.event_type) + "</td><td>" + escapeHtml(a.actor) + "</td><td>" +
        escapeHtml(a.outcome) + "</td></tr>").join("") + "</table>";

  return page(
    "Dashboard",
    section("Service status",
      "<p>Setup is complete. Database: configured. Webhook secret configured: " +
        (env.TELEGRAM_WEBHOOK_SECRET ? "yes" : "no") + ".</p>" + botStatus + webhookStatus) +
    section("OAuth clients", clientRows) +
    section("OAuth grants", grantRows) +
    section("Observed chats", chatRows) +
    section("Telegram updates", updateRows) +
    section("Audit history", auditRows) +
    section("Maintenance",
      "<p>" +
      actionForm(csrfToken, "delete_observed", "Delete observed chats and updates") + " " +
      actionForm(csrfToken, "clear_audit", "Clear audit history") +
      "</p>" +
      "<p>Recovery: if the owner password is lost, run the documented recovery procedure " +
      "with OWNER_RECOVERY_SECRET (POST /recover). Recovery deletes the owner, all sessions, " +
      "and all OAuth grants and tokens, and reopens one-time setup.</p>" +
      "<p>Deployment: every push to <code>main</code> runs checks, applies numbered D1 migrations, " +
      "deploys the Worker and executes the post-deploy smoke test. Pull requests do not deploy.</p>") +
    "<form method=\"post\" action=\"/logout\">" +
    "<input type=\"hidden\" name=\"csrf_token\" value=\"" + escapeHtml(csrfToken) + "\">" +
    "<button type=\"submit\">Log out</button></form>",
  );
}
