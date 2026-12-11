// Server-rendered owner panel pages. No client-side JavaScript, no
// secrets in markup, and every untrusted value is HTML-escaped.
import { escapeHtml } from "./http.js";

function page(title, body) {
  return (
    "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n" +
    "<title>" + escapeHtml(title) + " — Telegram Bot MCP</title>\n" +
    "<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 1rem;color:#111} " +
    "h1{font-size:1.4rem} label{display:block;margin:.6rem 0} input,select,textarea{width:100%;padding:.45rem} " +
    "button{padding:.5rem 1rem;margin-top:.6rem} .error{color:#8a0000} table{border-collapse:collapse;width:100%} " +
    "td,th{border:1px solid #ccc;padding:.35rem;text-align:left;font-size:.9rem} code{word-break:break-all}</style>\n" +
    "</head>\n<body>\n<h1>" + escapeHtml(title) + "</h1>\n" + body + "\n</body>\n</html>\n"
  );
}

export function setupPage({ error = null, bootstrapConfigured = true } = {}) {
  const notice = bootstrapConfigured
    ? "<p>One-time owner setup. This page closes permanently after a successful setup.</p>"
    : "<p class=\"error\">The bootstrap secret is not configured on this Worker. Set OWNER_BOOTSTRAP_SECRET first.</p>";
  const err = error ? "<p class=\"error\">" + escapeHtml(error) + "</p>" : "";
  return page(
    "Setup",
    notice + err +
      "<form method=\"post\" action=\"/setup\">" +
      "<label>Bootstrap secret <input type=\"password\" name=\"bootstrap_secret\" autocomplete=\"off\" required></label>" +
      "<label>New owner password (at least 12 characters) <input type=\"password\" name=\"password\" autocomplete=\"new-password\" required></label>" +
      "<label>Repeat password <input type=\"password\" name=\"password_confirm\" autocomplete=\"new-password\" required></label>" +
      "<button type=\"submit\">Create owner</button></form>",
  );
}

export function loginPage({ error = null, next = "/dashboard" } = {}) {
  const err = error ? "<p class=\"error\">" + escapeHtml(error) + "</p>" : "";
  return page(
    "Login",
    err +
      "<form method=\"post\" action=\"/login\">" +
      "<input type=\"hidden\" name=\"next\" value=\"" + escapeHtml(next) + "\">" +
      "<label>Password <input type=\"password\" name=\"password\" autocomplete=\"current-password\" required></label>" +
      "<button type=\"submit\">Log in</button></form>" +
      "<p><a href=\"/setup\">First-time setup</a></p>",
  );
}

export function consentPage({ client, scopes, redirectUri, state, codeChallenge, resource, csrfToken, error = null }) {
  const err = error ? "<p class=\"error\">" + escapeHtml(error) + "</p>" : "";
  const scopeList = scopes
    .map((s) => "<li><code>" + escapeHtml(s) + "</code></li>")
    .join("");
  return page(
    "Authorize application",
    err +
      "<p>The application <strong>" + escapeHtml(client.display_name ?? client.client_id) + "</strong> " +
      "requests access to your Telegram bot through this MCP server.</p>" +
      "<p>Redirect target: <code>" + escapeHtml(redirectUri) + "</code></p>" +
      "<p>Requested scopes:</p><ul>" + scopeList + "</ul>" +
      "<p>Approval creates a grant for this client only. You can revoke it at any time from the dashboard.</p>" +
      "<form method=\"post\" action=\"/oauth/authorize\">" +
      "<input type=\"hidden\" name=\"csrf_token\" value=\"" + escapeHtml(csrfToken) + "\">" +
      "<input type=\"hidden\" name=\"response_type\" value=\"code\">" +
      "<input type=\"hidden\" name=\"client_id\" value=\"" + escapeHtml(client.client_id) + "\">" +
      "<input type=\"hidden\" name=\"redirect_uri\" value=\"" + escapeHtml(redirectUri) + "\">" +
      "<input type=\"hidden\" name=\"scope\" value=\"" + escapeHtml(scopes.join(" ")) + "\">" +
      "<input type=\"hidden\" name=\"state\" value=\"" + escapeHtml(state) + "\">" +
      "<input type=\"hidden\" name=\"code_challenge\" value=\"" + escapeHtml(codeChallenge) + "\">" +
      "<input type=\"hidden\" name=\"code_challenge_method\" value=\"S256\">" +
      "<input type=\"hidden\" name=\"resource\" value=\"" + escapeHtml(resource) + "\">" +
      "<button type=\"submit\" name=\"action\" value=\"approve\">Approve</button> " +
      "<button type=\"submit\" name=\"action\" value=\"deny\">Deny</button></form>",
  );
}

export function statusPage({ csrfToken, botConfigured }) {
  return page(
    "Dashboard",
    "<p>Owner session is active.</p>" +
      "<p>Telegram bot token configured: " + (botConfigured ? "yes" : "no") + "</p>" +
      "<form method=\"post\" action=\"/logout\">" +
      "<input type=\"hidden\" name=\"csrf_token\" value=\"" + escapeHtml(csrfToken) + "\">" +
      "<button type=\"submit\">Log out</button></form>",
  );
}

export function errorPage(title, message, statusNote = null) {
  return page(
    title,
    "<p class=\"error\">" + escapeHtml(message) + "</p>" +
      (statusNote ? "<p>" + escapeHtml(statusNote) + "</p>" : "") +
      "<p><a href=\"/dashboard\">Dashboard</a></p>",
  );
}

export { page };
