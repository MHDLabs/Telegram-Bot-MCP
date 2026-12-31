# Implementation plan and status

## Product objective

Maintain a single-owner Telegram Bot API controller exposed as a typed, OAuth-protected MCP server on Cloudflare Workers and D1. Preserve explicit Telegram owner consent, per-client scopes, bounded data handling and a small serverless footprint.

## Published release and current source

The latest stable release is [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), published 31 December 2026. The current application exposes 40 typed MCP tools and D1 schema version 12. The self-service installer, central Deployer, release artifacts and Telegram Update Center are implemented and published.

The installer is live at https://mhdlabs.github.io/Telegram-Bot-MCP/ and the Deployer is live at https://telegram-bot-mcp-deployer.mhdlab.workers.dev/.

## Completed implementation

1. Enforce authenticated OAuth client identity and token ownership on revocation.
2. Invalidate grant-related access tokens when a refresh-token family is revoked.
3. Add `telegram:archive` as a separate permission for the four archive-content tools and explain scope meaning in the Telegram owner consent prompt.
4. Return machine-readable state when Telegram accepts an operation but D1 archive persistence fails.
5. Run Gitleaks and npm audit before CI/deploy/release gates; use Node.js 24 throughout repository workflows.
6. Maintain the 30-day bounded archive and append-only migration history.
7. Add the central stateless Deployer and GitHub Pages installer.
8. Add independent Worker + D1 provisioning, standard-name existing-resource detection, Force Deploy and confirmed delete-and-fresh-install UI flows.
9. Add stable-release discovery, release manifest and SHA-256 bundle verification.
10. Add in-Worker migrations 0001–0012 and OTA state.
11. Add six-hour update checks and the Telegram Update Center.
12. Change main-push deployment so it deploys the central Deployer and Pages; retain direct primary-Worker deployment as an explicit manual-only workflow.
13. Publish v2.3.1 with `worker.js`, `manifest.json` and `worker.js.sha256`.

## Automated and live verification

Current main-head CI run [52981571310](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571310) passed on 31 December 2026: 194 unit tests, 33 Worker/MCP compatibility checks, Gitleaks and `npm audit --audit-level=high`.

Deploy Platform run [52981571268](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571268) successfully deployed the Deployer and GitHub Pages. v2.3.1 release build run [52981707419](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707419) passed its release validation and artifact upload.

The owner separately confirmed live tests for a fresh Worker/D1 installation, Force Deploy over an existing standard-name installation, delete-and-fresh-install, and Telegram Update Center interaction. These are owner-reported results; see [EVIDENCE.md](../EVIDENCE.md).

## Remaining work

| Area | Goal | Status |
| --- | --- | --- |
| Independent security assurance | Review OAuth/CIMD, Deployer, token storage, scopes, webhook, archive and CI/CD permissions | Open |
| OTA reliability | Exercise scheduled update, manual update, failure/retry, rollback and schema compatibility on non-production | Open |
| D1 integrity and recovery | Inspect actual migration state; perform isolated D1 export/restore and restored-Worker checks | Open |
| Existing-resource handling | Generalize beyond fixed Worker/D1 names and verify Worker-to-D1 identity before destructive actions | Open |
| Cron handling | Decide whether Force Deploy should merge project schedules with custom Cron Triggers | Open |
| Deployer version | Align `DEPLOYER_VERSION` code constant with the Deployer Wrangler `SERVICE_VERSION` | Open |
| Owner continuity | Design owner transfer/recovery, credential rotation and incident procedures | Open |
| Live interoperability | Expand live tests of all 40 tools and supported third-party MCP clients | Open |

## Current architecture and workflows

- Telegram remains the only owner-administration surface.
- OAuth Authorization Code + PKCE S256 protects the MCP endpoint.
- Scope checks and input validation run before Telegram operations.
- D1 stores OAuth state, webhook metadata, audit events, rate limits, message archive and OTA state.
- GitHub Actions owns project CI, central Deployer/Pages deployment and release bundle builds.
- Push to `main` deploys the central Deployer and Pages. Legacy direct deployment of the maintainer's primary Worker is manual-only and requires `confirm_legacy=LEGACY`.
- `main` is unprotected by owner preference; no branch-protection or protected-environment approval gate is claimed.

## Engineering rules

- Keep the implementation small and focused.
- Use Node.js 24 for repository tooling.
- Keep SQL migrations append-only and preserve old migrations.
- Do not add new Cloudflare products or non-requested features.
- Distinguish automated checks from owner-reported live verification.
- Never modify published tags or release assets.
- Do not describe the current Deployer/Force/Delete flows as supporting arbitrary custom Worker/D1 naming until those cases are implemented and tested.