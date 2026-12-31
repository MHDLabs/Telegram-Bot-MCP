# Security model

## Product and trust boundaries

This is a single-owner personal installation: one Cloudflare Worker, one D1 database, one Telegram bot and one registered private Telegram admin chat. It is not a multi-tenant SaaS service or a Telegram userbot.

The latest stable release is v2.3.1 with 40 typed tools and D1 schema version 12. Always assess the exact deployed Worker tag/ref; changes after a published tag are not retroactively part of that release.

## Control boundaries

- **Owner control:** administrative actions are accepted only from the registered Telegram admin chat and user. OAuth approval and denial happen through Telegram inline buttons.
- **MCP access:** the /mcp endpoint requires OAuth. Unauthenticated requests are rejected before tool execution.
- **Per-client authorization:** each client has its own grant and approved scopes. Every tool declares and enforces its required scope.
- **Archive privacy:** archived message content is not covered by telegram:read. The four archive-content tools require the separate telegram:archive scope.
- **High-impact operations:** destructive and administrative tools require confirm: true in addition to the required scope.
- **Webhook trust:** Telegram webhook requests are authenticated with the configured secret token before update processing.
- **Secret boundary:** the Telegram bot token and webhook secret remain Worker secrets. They are not returned by tools or exposed in normal responses.
- **OTA credential boundary:** autonomous OTA stores the user's Cloudflare API Token as a Worker secret in that user's account. This broad deployment-capable token is a known security-deferred trade-off; the current design is not claimed to be least privilege or independently audited.
- **API boundary:** Telegram methods are called through a typed allowlist. The MCP server is not an arbitrary Bot API method/body proxy.

## OAuth security controls

- Authorization Code grant with PKCE S256 and required state binding.
- Exact registered redirect URI matching; no wildcard or prefix redirect matching.
- Short-lived, single-use authorization codes bound to client, redirect URI, PKCE challenge, resource audience and approved scopes.
- Audience-bound access tokens with expiry, active-grant and scope validation on every MCP request.
- Cryptographically random opaque tokens; token and authorization-code hashes, not plaintext credentials, are persisted.
- Refresh-token rotation. Reuse of a rotated refresh token revokes its token family and records an audit event.
- Revocation requests authenticate the requesting client and enforce ownership of the presented access or refresh token. Unknown or foreign tokens return a non-disclosing success response after the client is authenticated.
- Revoking a refresh token also invalidates access tokens issued under the same authorization grant.
- Owner-controlled client/grant revocation and OAuth issuer/protocol metadata.
- Client ID Metadata Documents as the preferred supported path where advertised, with Dynamic Client Registration fallback. CIMD retrieval is bounded, HTTPS-only, rejects redirects, enforces document constraints and applies lookup rate limits. The server does not claim unsupported private-key client authentication.

## HTTP and request protections

- Production routes use HTTPS.
- Redirect URIs and canonical origin are validated; arbitrary forwarded host headers are not trusted as the canonical issuer.
- Request bodies and external metadata documents are bounded before parsing/processing.
- Authentication, OAuth, MCP and owner-related responses use no-store behavior where applicable.
- Security headers include content-type protection and a restrictive Content Security Policy on relevant HTML responses.
- CORS is disabled by default for the MCP transport. The separate central Deployer currently uses wildcard CORS for its installer-facing API; CORS is not an authorization boundary. Deployer operations rely on credentials supplied by the requester.
- Errors are normalized; sensitive upstream details and internal storage exceptions are not returned as raw responses.

## Telegram and webhook protections

- Webhook secret validation occurs before update parsing.
- Update IDs are deduplicated and processing uses retryable claim leases.
- Ordinary webhook observation telemetry retains metadata/provenance rather than the raw webhook request body.
- The separate 30-day message archive stores selected message fields, text/captions, selected entities, media identifiers/metadata, sender/chat identifiers and inline reply_markup including callback_data. It is not complete Telegram history.
- Telegram API methods, destinations and method-specific payloads are validated.
- Telegram 429 responses surface retry_after; non-idempotent operations are not blindly retried.
- All telegram:send tool calls share a 30-unit/60-second fixed window per OAuth grant; media-group requests consume one unit per item.
- Direct writes distinguish definitive Telegram rejections from ambiguous network/timeout/HTTP 5xx outcomes. Ambiguous delivery explicitly prohibits automatic retries.
- When Telegram accepts a write but D1 archival fails, the tool returns delivery_status: sent and archived: false so an agent does not duplicate the Telegram operation.
- Upload/download sizes are bounded: document upload is limited to 8 MiB and file download to 4 MiB.
- Callback-query records expire after 24 hours. Only callback data prefixed with mcp: and no larger than 64 UTF-8 bytes is retained in that separate telemetry path. Secrets must never be placed in callback data.
- Bot tokens are redacted from errors/logging paths.

## Owner administration limitations

There is no web dashboard, password login, owner-password hashing, browser session or browser consent form. The browser waiting page only polls the result of a Telegram approval request.

The first private account to send /start during initial bootstrap becomes the admin. This is not a complete admin transfer or account-recovery mechanism. Safe transfer/recovery remains open work; do not add an unauthenticated takeover path.

## Current assurance and remaining work

The current v2.3.1 main-head CI passed on 31 December 2026: [run 52981571310](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571310) reported 194 unit tests, 33 Worker/MCP compatibility checks, no Gitleaks findings and a passing `npm audit --audit-level=high`. [Deploy Platform run 52981571268](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571268) deployed the central Deployer and Pages; [release build run 52981707419](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707419) passed and uploaded v2.3.1 artifacts.

The owner confirmed live tests for fresh Worker/D1 installation, Force Deploy over an existing standard-name installation, delete-and-fresh-install and Telegram Update Center interaction. These are owner-reported tests, not an independent security assessment or a complete live regression matrix.

The following remain separate:
- Independent review of OAuth/CIMD, MCP scopes, webhook validation, public Deployer handling, Worker-secret token storage, archive retention, file handling and CI/CD permissions.
- Non-production scheduled OTA, manual OTA, failure/retry and rollback exercises, including schema compatibility. Worker code rollback does not automatically reverse D1 migrations.
- D1 integrity, export/restore and restored-Worker recovery drills. No backup/restore CLI is included in the current product.
- Safe admin transfer/recovery and incident procedures.
- Expanded live execution of all 40 tools through supported third-party MCP clients.

The fix branch adds a secret-protected `/internal/verify-installation` route that applies migrations and reads the live D1 `_migrations` registry; the public `/health` endpoint itself still reports only the source schema constant. The same branch selects the existing Worker's actual D1 binding for Force Deploy, protects against shared/decoy D1 use during reuse and deletion, and merges existing Cron schedules with project schedules. These fixes are CI-tested but not deployed; the internal verification route requires a new Worker release before the Deployer is updated. D1 reference scanning is limited to 40 other Workers under the Free-plan subrequest budget and fails closed above that limit. It also refuses reuse/deletion when Cloudflare reports a non-default environment whose D1 binding cannot be inspected safely.

The fix branch aligns the Deployer `DEPLOYER_VERSION` source constant with `SERVICE_VERSION=2.3.1`; the live Deployer is unchanged until its update is deployed. The repository's `main` branch is unprotected by owner preference. Push to `main` deploys the central Deployer and Pages; legacy primary-Worker deployment is manual-only. No protected-environment approval gate or independent audit is claimed.

See [Security requirements](SECURITY-REQUIREMENTS.md), [Testing](TESTING.md), [Operations](OPERATIONS.md) and [Verification evidence](../EVIDENCE.md).

## 30-day archive data handling

Supported message updates and messages sent/edited through the MCP server are retained locally for up to 30 days. Stored content is selected and bounded: text/captions, selected entities, chat/sender identifiers, media IDs/metadata and inline reply_markup, including callback_data. Pre-edit snapshots have their own 30-day expiry. This is separate from the 24-hour callback-query telemetry retention.

The message_review_requests and message_review_upload_chunks tables remain in D1 only for append-only compatibility with older deployments. Current code creates no new review requests or upload chunks. The 15-minute scheduled cleanup remains to expire and remove rows left by older versions. Do not delete legacy SQL migrations or disable this cleanup while old rows may exist.

Existing OAuth grants do not contain telegram:archive. A client must reconnect and explicitly approve this scope before reading archive content. The owner accepted the 30-day archive and retention of inline-keyboard callback_data on 29 December 2026. This policy acceptance does not replace independent security review or live verification.
