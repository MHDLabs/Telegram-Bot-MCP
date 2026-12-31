# Roadmap

## Release and source status

- **Latest published release:** [v2.1.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.1.0), published 20 December 2026. It contains 33 tools and D1 schema version 5.
- **Current source candidate:** v2.3.0 on `feat/self-service-platform` contains 40 typed tools and D1 schema version 12. It includes the v2.2.0 candidate work (separate telegram:archive permission, OAuth revocation hardening, structured send/archive-failure reporting and security-gated release workflows — see the Unreleased [2.2.0] changelog section) and adds the self-service platform: GitHub Pages installer, stateless central Deployer Worker, adopt mode for existing installations, OTA updates with a Telegram Update Center, and in-Worker migrations 1–12. **v2.3.0 is not published or deployed; installer/deployer URLs are pending.** See [SELF-SERVICE.md](SELF-SERVICE.md).
- **Previous release:** [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026 with 18 tools.
- **Legacy release:** v1.0.0 is an unauthenticated prototype and must not be used for public or sensitive access.

## Implemented capabilities

| Area | Status |
| --- | --- |
| Telegram-only single-owner administration | Implemented |
| OAuth Authorization Code + PKCE S256, Telegram consent, client registration and refresh-token rotation | Implemented |
| Typed, scoped Telegram MCP tools | 40 tools in current source |
| Rich Messages, media, albums, keyboards, callbacks and bounded file transfer | Implemented |
| Direct message sends and confirmed message edits | Implemented |
| 30-day local message archive with immutable pre-edit snapshots | Implemented; archive tools require telegram:archive |
| OAuth client-bound token revocation and refresh-grant access-token invalidation | Implemented in v2.2.0 candidate |
| Gitleaks and npm audit before CI/deploy/release gates | Implemented in candidate workflows |
| Self-service installer (GitHub Pages, `site/`) + stateless Deployer Worker (`deployer/`) | Implemented in v2.3.0 source; deployment/publication pending |
| Adopt mode for existing installations (preserves Worker/D1/OAuth/archive, never deletes) | Implemented in v2.3.0 source; live adoption unverified |
| OTA updates from GitHub Releases (6-hour check, manifest + SHA-256 verification, Versions/Deployments APIs) | Implemented in v2.3.0 source; live update unverified |
| Telegram Update Center (🔄 آپدیت‌ها): check, manual update, auto-update toggle | Implemented in v2.3.0 source; live use unverified |
| In-Worker migrations 1–12 (fresh and existing databases, no Wrangler needed) | Implemented in v2.3.0 source; live migration unverified |
| D1 schema version | 12 in v2.3.0 source (migration 0012 `update_state`); 5 in published v2.1.0 |

## Remaining work

1. **Release-candidate readiness:** finish documentation and PR review, inspect the complete diff and ensure the final branch-head CI passes.
2. **Self-service publication (pending):** make the workflow changes through the GitHub website in a browser (individually, as their own commits), publish the v2.3.0 release assets (`manifest.json` via `scripts/build-manifest.mjs`, `worker.js`, SHA-256), deploy the Deployer Worker, publish the GitHub Pages installer, and only then record the real installer/deployer URLs. Each step needs separate approval.
3. **Live self-service verification:** with a dedicated test account/bot, verify fresh install, adoption of an existing installation, the 6-hour OTA check, manual and automatic updates via the Update Center, and in-Worker migrations on fresh and existing databases.
4. **Live interoperability:** after a separately approved merge and deployment, test OAuth, archive-scope consent and all 40 tools through a supported MCP client and dedicated Telegram test chat.
5. **Independent security review:** assess OAuth/CIMD, MCP scopes, webhook boundaries, archive retention, file handling, CI/CD permissions and the deferred broad-Cloudflare-token OTA design beyond automated scans. Narrowing the stored token's power is explicitly deferred, not solved.
6. **Operational continuity:** design safe owner transfer/recovery, credential rotation and operation-specific retry behavior. Avoid duplicate non-idempotent messages after ambiguous outcomes. Decide separately if/when the legacy push-to-`main` production deployment is retired, only after the self-service replacement is verified.

## Verification boundaries

For the v2.2.0 candidate, the final CI run 52942309571 passed on commit 9d598f9547daed892bdcd15cc625f88b1759172b on 31 December 2026: 165 unit tests, 33 compatibility checks, Gitleaks with no findings and npm audit with no high-severity findings. The preceding pre-cleanup commit 0984457920649ff8600faf4cc285bfe61f293dc5 passed 180 tests before the approved recovery test suite was removed. These tests use fixtures, SQLite-backed D1 and Telegram stubs. They do not prove live Telegram integration, real D1 behavior, production deployment or an independent security audit.

For the v2.3.0 self-service candidate, no live deployment exists yet: the installer, deployer and OTA path have not been verified against a real Cloudflare account, real D1, the live Telegram Bot API or published GitHub Release assets. Do not describe self-service installation, adoption or OTA updates as available until the publication and live-verification steps above are done.

main is currently unprotected. A merge to main currently still triggers the legacy production deployment workflow. Merge/deployment and release publication are separate approval gates and must not be inferred from branch-level CI success.

## Scope boundaries

- One installation, one owner and one Telegram bot. The central installer/deployer never host user bots or user data; every installation is independent in the user's own account.
- Cloudflare Workers and D1 free tier only; add another Cloudflare service only for a demonstrated need and owner approval.
- No unrestricted Telegram Bot API proxy or Telegram userbot behavior.
- No claim of complete Telegram history, global contact discovery or access to updates Telegram does not deliver.
- Published release tags and assets are immutable project history; never rewrite them.
