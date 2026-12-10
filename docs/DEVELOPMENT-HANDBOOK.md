# Development handbook

## Current baseline

The current v1.0.0 release provides one unauthenticated MCP tool, `send_message`, on Cloudflare Workers. It supports text and optional Telegram HTML. It does not include owner authentication, OAuth, a dashboard, a database, webhook ingestion or contact discovery.

## Documentation language

All repository documentation, explanatory comments, changelogs, release notes and agent instructions must be written in English. Do not add translated copies or language-specific documentation variants.

## Local checks

Use the repository's existing Node.js requirements and scripts. Never commit `.dev.vars`, bot tokens, OAuth secrets or generated local credentials.

## Change discipline

- Keep changes scoped to one milestone.
- Do not add dependencies or Cloudflare services without a demonstrated need.
- Keep schemas explicit and validate at trust boundaries.
- Keep read operations separate from write operations.
- Add focused tests for security, parsing, persistence, retry and state changes.
- Update the English documentation when behavior changes.
- Update changelog and release notes only for implemented behavior.

## Deployment and release

The current release workflow produces the single-file `worker.js` artifact for a version tag. The future panel may require static assets, D1 migrations and additional bindings; update the artifact and Dashboard deployment guide before claiming the old single-file workflow remains sufficient.
