# #36 — Add dedicated backup import/export worker

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/36
- **Status:** Open

## Details
Add a dedicated async worker for notebook backup export and import. Core remains responsible for authorization, job state, and narrow storage access. Follow the [compile and backup modernization plan](../compile-modernization.md) and the [backup and publication schema](../import-export-publication-schema.md). Export and new-format import can run on the HTTP backup worker when dispatch supports them. Import stages assets and entry content, then publishes them with the metadata and job completion in one transaction, so a failed import leaves the notebook unchanged. If dispatch is unavailable, backup returns 503 and the website uses the existing client ZIP path, including legacy archives. Compose HTTP dispatch and production Cloud Tasks can run the backup worker.

Worker delivery follows the HTTP-only / Cloud Tasks migration in [#96](./96-cloud-tasks-http-workers.md); do not add another Pub/Sub-specific receiver.

## Acceptance criteria

- Keep saved versions as PDFs only. Generate portable LaTeX from the same current notebook snapshot as editable backup data; clearly distinguish it from historical saved PDFs.
- Export a versioned, documented ZIP containing editable notebook metadata, entry content, referenced assets, saved PDFs, and the current-state LaTeX source. Share identical assets where practical and report incomplete or unavailable artifacts explicitly.
- Import supported new and legacy backups into the chosen notebook using documented last-write-wins behavior, validating the entire archive before applying it; restore editable metadata, TipTap content, and referenced assets only. Never restore or execute source files, PDFs, share links, or access controls.
- Use existing async job progress and permission patterns; implement bounded streaming, cancellation/failure cleanup, retention, and retries without duplicated publication or cross-tenant access.
- Test migration, round trips, concurrent compile/save/export, malicious ZIPs, asset sharing, and offline rebuilding of current-state source. Document user behavior, contracts, deployment and operations before closure.

GitHub/S3 targets from the original proposal are deferred; this issue does not require them to deliver local ZIP backup/import.
