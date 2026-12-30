# D1 recovery runbook

This runbook applies to the \`feat/message-archive-review-ui\` branch, which currently uses D1 schema version 11 and Wrangler \`4.172.1\` from \`package-lock.json\`. The published \`v2.1.0\` release remains at schema version 5. Always check the exact Worker and database version before a recovery operation.

## Data sensitivity and backup policy

A full D1 export contains private operational data. Depending on the rows present, it can include OAuth client/grant metadata, Telegram chat and user identifiers, archived message text and captions, structured message content, pre-edit snapshots, and (only if leftover rows exist from older deployments) legacy message-review action payloads and temporary upload bytes. OAuth access and refresh tokens are stored as hashes, but that does not make the export non-sensitive.

Recommended baseline:

- Create a portable export weekly during a low-traffic period and immediately before every deployment that changes the D1 schema.
- Retain the latest 14 days of weekly/pre-migration exports, subject to the owner's approved storage policy.
- Store both \`backup.sql\` and \`manifest.json\` only in owner-controlled encrypted storage with TLS in transit and restricted write/read access.
- Keep the backup directory private (\`0700\`) and both files private (\`0600\`). The backup script enforces these modes for the output directory and files.
- Never commit backups, upload them as repository files or GitHub Actions artifacts, attach them to issues/PRs, or paste their contents into logs or chat.
- The script does **not** encrypt the SQL dump and does not upload it anywhere. Use an encrypted volume or encrypted storage service. If encryption wraps the files, decrypt them only into a private directory outside the repository before restore verification.
- The manifest contains the source database name/ID, schema version, ordered migrations, table/index names, table row counts, export timestamp, the 14-day policy expiry, source commit, Wrangler/Node versions, SQL size and SHA-256 digest. The digest detects accidental corruption; the manifest is not signed and does not prove authenticity if an attacker can replace both files.

Cloudflare D1 Time Travel is a separate point-in-time recovery option. It is always enabled for databases on D1's production storage backend and retains 7 days on Workers Free or 30 days on Workers Paid. Check the database's storage version first; legacy alpha databases do not support the Time Travel API. A Time Travel restore overwrites the database in place and is destructive. It is not a substitute for a portable export. See [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

A Wrangler D1 export blocks other requests to that database while it runs, so schedule it outside peak usage. D1 export does not support virtual tables (including FTS5 virtual tables); confirm the source schema does not contain any before starting the export. If one exists, stop and plan a separately reviewed export/rebuild procedure rather than modifying production schema as part of this backup task. Wrangler supports full database export and importing a SQL dump using \`d1 execute --file\`; D1's documented bulk import limit is 5 GiB. See [D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) and [Wrangler D1 commands](https://developers.cloudflare.com/d1/cli-commands/).

## Create a portable backup

Run this only from an approved, controlled runner/host with the repository checked out, its pinned dependencies installed, and access to the intended Cloudflare account. Do not write the output into the repository.

Required environment variables:

- \`CLOUDFLARE_API_TOKEN\`
- \`CLOUDFLARE_ACCOUNT_ID\`

The token must have the minimum D1 access required for listing and exporting the database. Do not put credential values in command arguments or logs.

\`\`\`sh
npm ci
npm run d1:backup -- \\
  --confirm-remote-export \\
  --database-id <exact-d1-database-uuid> \\
  --output-dir <private-encrypted-storage-directory>
\`\`\`

The command verifies that the supplied UUID matches the configured \`telegram-bot-mcp\` database in the authenticated account, checks the installed Wrangler version against \`package-lock.json\`, verifies the runtime migration history through schema version 11, records schema objects and table row counts, exports SQL, and compares schema/migration/row-count snapshots before and after the export. It then writes the manifest and SHA-256 digest.

The snapshots detect schema, migration or row-count drift during the export window; they are not a content-level checksum of every live row. The SQL artifact checksum covers the exported file itself.

A backup is accepted only when the export is non-empty and all checks complete. On failure, the incomplete backup directory is removed. Preserve the successful manifest with the SQL artifact. The 14-day expiry is recorded in the manifest; the utility does not schedule exports or automatically delete expired backup directories, so retention cleanup must be performed under the external storage policy.

## Restore into an isolated D1 database

The restore verifier does not create or delete databases. First, an owner must create a **new disposable D1 database** in the intended Cloudflare account and record its exact name and UUID. Do not use the production database as the target.

Decrypt the backup into a private directory outside the repository if needed, then run:

\`\`\`sh
npm run d1:restore-verify -- \\
  --confirm-isolated-restore \\
  --backup-dir <private-backup-directory> \\
  --production-database-id <source-database-uuid-recorded-in-manifest> \\
  --target-database-id <new-isolated-database-uuid> \\
  --target-database-name <new-isolated-database-name>
\`\`\`

Before importing, the verifier checks the manifest format, source database identity, schema compatibility with this source tree, SQL file size and SHA-256 digest, the target name/UUID in the authenticated Cloudflare account, and that the target has no tables or indexes. It refuses to import into the source database or a target using the source database name.

After import it checks the exact ordered migration history, table/index names, per-table row counts and \`PRAGMA foreign_key_check\`. A mismatch fails the drill and the target remains isolated.

**Important:** a failed import may leave a partially populated target. The script deliberately does not delete or reset it. Do not reuse that database; keep it isolated and create a fresh disposable target after reviewing the failure. No cleanup or database deletion is automated.

A successful command verifies structural/data-count integrity only. It does not prove that a Worker bound to the restored database can serve requests, that OAuth clients can complete a full login, or that Telegram operations work. Those require a separate isolated Worker configuration and application smoke test. Do not point the production Worker at the drill database.

## Worker rollback

Worker rollback and D1 restore are separate operations. A Worker rollback changes the active Worker version; it does not roll back D1 data or schema. An older Worker may fail against a newer schema even when the code rollback itself succeeds.

Before considering rollback:

1. Record the current deployment and Worker version IDs.
2. Identify a known-good version and confirm its source commit, bindings, compatibility date and required secrets.
3. Compare that version's expected D1 schema with the database's current migration history.
4. Confirm the old code can read the current database schema. Prefer a forward fix or a backward-compatible expand/contract migration when compatibility is uncertain.
5. Obtain explicit owner approval for the exact production version and rollback action.

For read-only inspection, Wrangler supports:

\`\`\`sh
npx wrangler versions list --name telegram-bot-mcp --json
npx wrangler versions view <known-good-version-id> --name telegram-bot-mcp --json
\`\`\`

The actual rollback command is a production-changing action and must not be run as part of routine CI:

\`\`\`sh
npx wrangler rollback <known-good-version-id> --name telegram-bot-mcp
\`\`\`

Cloudflare rollback creates a new deployment routing 100% of traffic to the selected version. Connected D1 resources are not reverted. The 100 most recent Worker versions are retained; versions older than 30 days may be deleted. See [Workers rollback documentation](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) and [versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/).

No automated rollback script, production rollback or post-rollback smoke test is included in this branch change. The rollback drill remains open until an owner-approved, isolated/non-production test environment is available and the exact code/database compatibility is demonstrated.

## Production incident checkpoints

A production recovery requires a separate explicit owner decision. Before any destructive recovery:

- Identify the incident window and preserve relevant sanitized logs.
- Confirm the exact affected Worker, D1 database ID, deployed version and schema version.
- Select a known-good backup/bookmark and verify its integrity before changing production.
- Prefer an isolated restore rehearsal and application compatibility check.
- Decide whether the problem requires database recovery, Worker rollback or a forward fix; these are not interchangeable.
- Obtain explicit approval naming the exact production database/version and operation.
- Capture the pre-change bookmark/backup and post-change schema/health evidence.
- Validate health, OAuth discovery, anonymous MCP rejection, and the required authorized application operations.
- Record the final state, remaining data-loss window and owner sign-off.

Never assume a Worker rollback restores D1, or that restoring D1 to an earlier point makes the currently deployed Worker compatible.
