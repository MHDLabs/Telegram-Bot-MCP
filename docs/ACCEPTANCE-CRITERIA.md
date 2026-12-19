# Acceptance criteria

A criterion is complete only when its implementation, tests and evidence support the claim. Unit tests, handler compatibility, deployed smoke checks and live end-to-end verification are separate evidence levels.

## Engineering and deployment

- [x] Committed lockfile and reproducible dependency installation with `npm ci`.
- [x] Syntax checks cover application modules and deployment scripts.
- [x] Node test suite covers OAuth, cryptography, D1 storage/migrations, bot handlers, MCP tools, Telegram adapter behavior, validation and webhook processing.
- [x] Handler-level compatibility checks exercise MCP JSON-RPC over local HTTP with a SQLite-backed D1 adapter and Telegram test doubles.
- [x] CI runs syntax/unit checks and compatibility checks on Node.js 22 and 24.
- [x] Production workflow applies remote D1 migrations, deploys the Worker, configures the Telegram webhook and runs deployed HTTP smoke checks.
- [x] Latest recorded CI and deployment runs passed on source commit `f9f4506`; see [Evidence](../EVIDENCE.md).
- [ ] Production rollback is verified against a known-good deployment.
- [ ] A protected GitHub Environment or equivalent approval gate is configured for production deployments.
- [ ] Main branch protection requires review and passing checks before merge/push.
- [ ] Dependency and secret scans complete successfully.

## Telegram administration

- [x] The first private Telegram chat to send `/start` becomes the single admin chat.
- [x] Telegram bot commands and interactive callbacks are handled through the secret-validated webhook.
- [x] Admin controls cover OAuth requests, clients, grants, bot status, observed chats, update summaries, audit events and data cleanup.
- [x] Browser-based owner login, password management and web admin routes are absent from the current product.
- [ ] Admin menu behavior is exercised on a clean, newly provisioned installation.

## OAuth and MCP

- [x] Authorization-server and protected-resource metadata describe the implemented endpoints and scopes.
- [x] Authorization code flow enforces PKCE S256, state, exact redirect matching and explicit Telegram owner consent.
- [x] Authorization codes are short-lived, single-use and bound to the client, redirect URI, PKCE challenge, resource and approved scopes.
- [x] Access tokens enforce audience, expiry, revocation, active grant and scopes.
- [x] Refresh-token rotation and replay detection are covered by tests.
- [x] All 32 tools enforce their declared scopes and input schemas.
- [x] Advanced messaging covers validated inline/reply keyboards, reply/thread parameters, media types, albums, message copy/edit, callback acknowledgement and bounded file transfer.
- [x] Callback-query metadata is minimal and retained for no more than 24 hours; only `mcp:`-prefixed routing data (maximum 64 UTF-8 bytes) is stored.
- [x] Destructive and administrative tools require explicit confirmation.
- [x] Deployed smoke test rejects anonymous MCP requests with the OAuth resource challenge.
- [ ] A supported third-party MCP client completes discovery, OAuth approval, token exchange and a real tool call against the deployed Worker.

## Telegram integration

- [x] Bot API adapter allowlists methods, bounds calls and maps upstream failures safely.
- [x] Outbound tools validate numeric destinations and method-specific payloads.
- [x] Telegram 429 responses expose `retry_after` and are not blindly retried.
- [x] Webhook secret validation happens before update parsing; request bodies are bounded.
- [x] Update processing uses deduplication and retryable claim leases.
- [x] Stored webhook records omit raw message text and non-MCP callback payloads; only explicitly namespaced `mcp:` callback data is retained for 24 hours.
- [x] The deployed webhook URL and configured update list were confirmed with Telegram; no webhook error was reported during the recorded check.
- [x] Selected live Telegram Bot API operations succeeded: text, Rich Message, forward, poll and location.
- [ ] Every one of the 18 MCP tools is exercised through an authorized MCP session against the deployed Worker.
- [ ] Poll-vote collection is implemented and verified. It is not part of the current tool surface; the default webhook configuration does not request `poll_answer`.

## Storage, privacy and operations

- [x] OAuth tokens and authorization codes are stored as hashes.
- [x] Observed records retain metadata and provenance rather than message bodies.
- [x] Webhook update retention and bounded cleanup are implemented.
- [x] Install, deploy, migration, configuration and limitations are documented.
- [ ] D1 export and restore are verified end-to-end on a non-production database.
- [ ] Production rollback and recovery are verified.
- [ ] `npm audit` completes from a network that permits the audit endpoint.

## Release gate

- [ ] Unit, compatibility and production smoke checks pass on the exact release candidate.
- [ ] Third-party MCP client OAuth and tool-call interoperability is verified.
- [ ] D1 backup/restore and rollback are verified.
- [ ] Dependency and secret scans are completed.
- [ ] Release artifacts and documentation match the tagged source.
- [ ] The owner explicitly approves tag creation and publication.
