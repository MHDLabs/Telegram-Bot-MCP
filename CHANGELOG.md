# Changelog

All notable public changes to this project are documented here.

## Unreleased

- Contain the legacy public MCP endpoint: unauthenticated requests return 401 with a `WWW-Authenticate` Bearer challenge before any tool handler runs.
- Add D1 persistence with migration `0001_initial.sql`, a committed lockfile, and reproducible installs with `npm ci`.
- Add one-time owner bootstrap gated by `OWNER_BOOTSTRAP_SECRET`, PBKDF2-SHA256 password hashing (210,000 iterations), hashed server-side sessions, CSRF tokens plus Origin checks, D1-backed login throttling, and recovery via `OWNER_RECOVERY_SECRET`.
- Add a full OAuth authorization server: protected-resource and authorization-server metadata, Dynamic Client Registration, Client ID Metadata Document support, Authorization Code with mandatory PKCE S256 and state, explicit owner consent, refresh-token rotation with replay revocation, and RFC 7009 revocation.
- Add a protected MCP server with 18 scoped tools (read, send, manage, admin) over allowlisted Telegram Bot API methods; destructive and admin tools require `confirm: true`.
- Add a secret-validated Telegram webhook with 256 KB body limit, deduplication by `update_id`, and no message-text storage.
- Add a server-rendered owner dashboard with revocation and maintenance actions backed by real data.
- Add handler-level compatibility checks (`npm run compat`, 23 checks), operations/spec-notes/tool documentation, and an evidence record. Production deployment, live Telegram delivery, and third-party MCP client verification remain unverified (see `EVIDENCE.md`).
- Deployment is free-tier-only: Cloudflare Workers + D1, no credit card and no paid feature required.

## [1.0.0] - 2026-12-10

First public release baseline.

- Provide a stateless HTTP MCP endpoint on Cloudflare Workers.
- Expose the Telegram send_message tool for plain text and HTML messages.
- Validate numeric chat IDs and Telegram message text.
- Deploy to Cloudflare through the optional GitHub Actions deployment workflow.
- Build a single-file worker.js bundle from version tags and attach it to the matching GitHub Release.
- License the project under MIT.

### Security status

This release is intentionally unauthenticated. It has no OAuth, API key, authorization layer, recipient allowlist, application-level rate limit, database, or inbound Telegram update handling. It is not safe for public multi-user or sensitive use.

Public versioning starts at 1.0.0. The earlier 2.0.0 value was used during initial development and was not published as a GitHub Release.
