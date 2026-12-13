# Acceptance criteria

A criterion is complete only when its implementation, tests and documentation support the claim. Local tests, handler compatibility and live verification are separate levels of evidence.

## Engineering and installation

- [x] Committed lockfile and reproducible dependency installation with `npm ci`.
- [x] Syntax checks cover all application modules and deployment scripts.
- [x] Node test suite covers authentication, crypto, dashboard, D1 setup, MCP tools, migrations, OAuth, validation, webhook, HTTP helpers, Telegram adapter behavior and Wrangler runtime configuration.
- [x] Handler-level compatibility checks exercise MCP JSON-RPC over local HTTP with D1 and Telegram test doubles.
- [x] CI runs syntax/unit checks and compatibility checks on pushes to `main` and pull requests.
- [x] Worker configuration enables the Agents SDK's required `nodejs_compat` flag and uploads source maps.
- [x] The manual deploy workflow is configured to run live smoke checks after deployment.
- [x] Ordinary pushes and pull requests do not deploy production.
- [ ] A protected GitHub Environment with required reviewers gates production deployment.
- [x] Fresh schema creation and repeated migration application are tested against the SQLite-backed D1 test adapter.
- [ ] Fresh and upgrade migrations are verified against a live D1 database.
- [ ] The corrected current Worker version passes the new post-deploy smoke checks.

## Owner experience

- [x] First setup requires an operator-provided bootstrap secret.
- [x] Only one owner can be created.
- [x] Setup closes after successful initialization; recovery requires the configured recovery secret.
- [x] Login, logout, session revocation, idle expiry and absolute expiry are tested.
- [x] State-changing browser requests enforce CSRF and same-origin Origin checks.
- [x] Session cookies use Secure, HttpOnly and SameSite attributes.
- [x] Post-login redirects are restricted to same-origin paths.
- [x] Recovery revokes owner sessions and OAuth grants/tokens.
- [x] The dashboard reads real D1 state and does not render configured secrets.

## OAuth and MCP

- [x] Authorization-server and protected-resource metadata describe the implemented endpoints and scopes.
- [x] Authorization code flow requires PKCE S256, state, exact redirect matching and owner consent.
- [x] Authorization codes are single-use and expire.
- [x] Access tokens enforce audience, expiry, revocation, active grant and scopes.
- [x] Refresh tokens rotate and replay revokes the token family.
- [x] Client/grant revocation is enforced.
- [x] All 18 tools enforce their declared scopes and input schemas.
- [x] Destructive and administrative tools require explicit confirmation.
- [x] Unauthenticated MCP requests are rejected before the tool transport runs.
- [ ] A supported third-party MCP client completes discovery and OAuth authorization against a deployed Worker.

## Telegram integration

- [x] The Bot API adapter allowlists methods, bounds calls and maps upstream failures safely.
- [x] Outbound send tools validate numeric destinations and method-specific payloads.
- [x] Telegram 429 responses expose `retry_after` and are not blindly retried.
- [x] Webhook secret validation happens before update parsing.
- [x] Webhook bodies are bounded, malformed requests are rejected and duplicate update IDs are ignored.
- [x] Persisted webhook records do not contain message text.
- [ ] Bot identity, outbound delivery and webhook delivery are verified against a real Telegram bot.
- [ ] The deployed dashboard clearly communicates the bot's Telegram visibility limits.

## Privacy and operations

- [x] Session and OAuth token values are stored as hashes.
- [x] HTML security headers, output escaping and bounded request bodies are tested.
- [x] Telegram bot-token redaction is tested for upstream error descriptions.
- [x] Observed data and audit events have owner-operated deletion controls.
- [x] Install, deploy, recovery, migration and rollback limitations are documented.
- [ ] D1 backup and restore are verified end-to-end.
- [ ] `npm audit` completes from an unrestricted network.
- [ ] Production deployment and rollback verified against the current commit.

## Release gate

- [ ] Unit, compatibility, migration, OAuth, MCP and live end-to-end checks pass.
- [ ] Dependency and secret scans complete.
- [ ] Live third-party MCP client and Telegram Bot API verification complete.
- [ ] Production deployment and rollback verified.
- [ ] Owner approves the next release and publication.
