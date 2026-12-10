# Changelog

All notable public changes to this project are documented here.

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
