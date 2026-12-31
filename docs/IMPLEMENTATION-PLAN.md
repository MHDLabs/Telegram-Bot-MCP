# Implementation plan and status

## Product objective

Maintain a single-owner Telegram Bot API controller exposed as a typed, OAuth-protected MCP server on Cloudflare Workers and D1. Preserve least-privilege scopes, Telegram owner consent, bounded data handling and a small operational footprint.

## Published release baseline

The latest published release is v2.1.0, with 33 MCP tools and D1 schema version 5. The earlier immutable v2.0.0 release contains 18 tools. v1.0.0 is an unauthenticated prototype and must not be deployed for public or sensitive use.

## Current source candidate: v2.2.0

The release/v2.2.0 branch carries the following work:

1. Enforce authenticated client identity and token ownership on OAuth revocation.
2. Invalidate grant-related access tokens when a refresh-token family is revoked.
3. Add telegram:archive as a separate permission for the four archive-content tools, and explain scope meaning in the Telegram owner consent prompt.
4. Return machine-readable state when Telegram accepts an operation but D1 archive persistence fails.
5. Run Gitleaks and npm audit before production deployment and release build; use Node.js 24 throughout the release workflow.
6. Align source/package/Worker metadata and docs to 40 tools and D1 schema v11.
7. Remove the unused D1 backup/restore CLI, tests and runbook, plus the stale phase handoff document.

No new D1 migration or data deletion is included. Migrations 0007, 0010 and 0011 remain append-only compatibility schema. The 15-minute cleanup for legacy rows remains enabled.

## Automated validation

The final documentation-and-deletion candidate commit 9d598f9547daed892bdcd15cc625f88b1759172b passed GitHub Actions run 52942309571 on 31 December 2026: 165 unit tests, 33 compatibility checks, Gitleaks with no findings and npm audit with no high-severity findings. The preceding source-only candidate commit 0984457920649ff8600faf4cc285bfe61f293dc5 passed run 52941010672 with 180 unit tests before the backup/restore test suite was removed. This automated evidence does not prove live Telegram, third-party client or production D1 behavior.

## Remaining acceptance work

| Area | Goal | Gate |
| --- | --- | --- |
| PR review | Inspect the exact source/docs diff and final PR text | Owner approves complete PR preview |
| Production deployment | Merge to main and verify automatic Worker/D1/webhook flow | Separate owner authorization; main is unprotected |
| Live interoperability | Test OAuth and all 40 tools with a supported MCP client and dedicated Telegram test chat | Separate authorization and exact test destinations |
| Security assurance | Independent review of OAuth, scopes, webhook, archive retention and CI/CD | Findings and regression tests documented |
| Operational continuity | Safe admin transfer/recovery, credential rotation and retry policy | Threat model, tests and runbooks |

## Current architecture

- Telegram is the only owner administration surface.
- OAuth Authorization Code + PKCE S256 protects the MCP endpoint.
- Scope checks and input validation run before Telegram operations.
- D1 stores OAuth state, webhook metadata, audit events, rate limits and a bounded message archive.
- GitHub Actions owns project builds, tests and deployment checks.
- Production deployment runs automatically on pushes to main.

## Engineering rules

- Keep the implementation small and focused.
- Use Node.js 24 for repository tooling.
- Keep SQL migrations append-only and preserve old migrations.
- Do not add new Cloudflare products or non-requested features.
- Distinguish automated checks from live verification.
- Never modify published tags or release assets.
