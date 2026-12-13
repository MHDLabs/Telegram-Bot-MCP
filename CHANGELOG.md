# Changelog

All notable public changes to this project are documented here. Changes on `main` that have not been released are listed under **Unreleased**.

## Unreleased

- Fix owner setup on Cloudflare Workers by limiting PBKDF2-HMAC-SHA256 to the Workers Web Crypto maximum of 100,000 iterations; reject unsupported stored iteration counts cleanly.

- Fix runtime D1 migrations by splitting SQL scripts into individual prepared statements instead of passing comment-prefixed multi-line scripts to `D1Database.exec()`.
- Deploy production automatically on every push to `main`, retain manual `workflow_dispatch` redeploys, and require unit, compatibility and post-deploy smoke checks.
- Enable the Agents SDK-required `nodejs_compat` runtime flag and upload Worker source maps for production diagnostics.
- Add a Wrangler configuration regression test and post-deploy smoke checks for health, root routing, D1-backed setup, OAuth discovery and anonymous MCP authorization.
- Contain the legacy public MCP route: unauthenticated requests are rejected before tool execution.
- Add D1 persistence, numbered migrations, a committed lockfile and reproducible installs with `npm ci`.
- Add one-time owner bootstrap, PBKDF2-SHA256 password hashing, hashed server-side sessions, CSRF and Origin checks, login throttling and recovery.
- Add OAuth discovery, Dynamic Client Registration, Client ID Metadata Documents, authorization code with mandatory PKCE S256, explicit consent, refresh-token rotation, replay detection and revocation.
- Add 18 scoped MCP tools over an allowlisted Telegram Bot API adapter.
- Add a secret-validated Telegram webhook, bounded request bodies, update deduplication and message-text-free persistence.
- Add an owner dashboard for bot status, OAuth clients/grants, observed chats, updates, audit events and maintenance actions.
- Add unit, security-regression and handler-level compatibility coverage; run both unit and compatibility checks in CI on Node.js 22 and 24.
- Restrict post-login redirects to same-origin paths, ignore malformed cookie encodings, validate explicitly supplied OAuth grant/response metadata, and redact bot tokens echoed in Telegram error descriptions.

## [1.0.0] - 2026-12-10

First public release baseline.

- Provide a stateless HTTP MCP endpoint on Cloudflare Workers.
- Expose Telegram `send_message` for plain text and HTML messages.
- Validate numeric chat IDs and Telegram message text.
- Build a single-file `worker.js` bundle and attach its SHA-256 checksum to the GitHub Release.
- License the project under MIT.

### Security status

This release is intentionally unauthenticated. It has no OAuth, API-key authentication, recipient allowlist, application-level rate limit, database or inbound Telegram update handling. It is not safe for public multi-user or sensitive use.

Public versioning starts at 1.0.0. The earlier 2.0.0 value was used during initial development and was not published as a GitHub Release.
