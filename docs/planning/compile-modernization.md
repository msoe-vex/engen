# Compile and backup modernization plan — #24, #26, #27, #36

Implementation is underway on `feat/compile-modernization`. Include [#36](https://github.com/msoe-vex/engen/issues/36) for the backup/import-export worker and publication artifacts.

For the current worktree, outstanding risks and next-agent execution order, see the [handoff](./compile-modernization-handoff.md).

**Progress:** The compile template and fonts now live in `services/compile/template`; the legacy submodule and unused website bundling script are removed. The worker uses LuaLaTeX with a color emoji fallback, and a PDF smoke fixture covers text, equations, images, tables, emoji, and disabled shell escape. Compile, judge, and backup now expose authenticated `POST /internal/jobs/run` receivers that claim leases, heartbeat, and persist terminal outcomes. Core can dispatch through local HTTP or Cloud Tasks behind `JobDispatchPort`; deploys default to Cloud Tasks, and the compile and judge workers keep `/pubsub` push receivers for rollback. Tables wrap cell content, keep headers readable, and support merged cells. Entry tags and server-side include/exclude compile filters are in place. Compile setup stores versioned layout settings and the compile page uses Setup, Versions, and Share. Backup export and new-format import can run as HTTP jobs when dispatch supports them. The Pub/Sub rollback path still returns 503 for backup jobs without consuming the compile/backup rate limit, and the website falls back to the existing client ZIP, including legacy import. Cloud Tasks sends backup jobs to the backup worker. Import stages assets and entry content, then publishes them with the metadata and job completion in one transaction, so a failed import leaves the notebook unchanged. Import restores editable content, tags, and compile settings, and still does not restore PDFs, generated source, or permissions. Destination entries absent from an imported archive are kept. After a compile, the preview notes when saved layout or tag filters differ from the displayed PDF. Accessors may inspect saved layout; archived notebooks cannot save it. HTTP/Tasks outbox rows stay until a job is terminal, so a released or expired lease can be redispatched, and 20 exhausted queued attempts fail the job. A clean offline rebuild of exported current-state LaTeX succeeded against the compile smoke image. Compose now uses `JOB_DISPATCH=http` and no longer starts the Pub/Sub emulator. Deploys default to Cloud Tasks. Worker `/internal/jobs/run` accepts the local shared secret or a Cloud Tasks OIDC token. Terraform creates Cloud Tasks queues, a backup Cloud Run service, and outbox reconcile scheduling when dispatch is `tasks`. After rebuilding Compose without the Pub/Sub emulator, a CLI compile produced a PDF, backup export produced a downloadable ZIP, and new-format import of that ZIP succeeded. Production compile succeeded on the Pub/Sub deploy. Cutover verification is documented in the [job dispatch cutover runbook](../ops/runbooks/job-dispatch-cutover.md).

## Direction

Keep the existing TipTap/Yjs document as the live source. Saved publications retain PDFs only. A notebook backup combines editable data, saved PDFs, and LaTeX generated from the current notebook state at export time. That LaTeX is not the historical source of a saved PDF and is a potentially lossy representation, not a promise of round-trip editing. The [backup and publication schema](./import-export-publication-schema.md) defines the proposed service boundary, archive, import behavior, and validation.

The supported `main.tex`, `notebook.sty`, and required fonts now live in `services/compile`. Each job already creates its own workspace. The planned styling work will add validated per-job configuration and section composition based on the notebook's settings; shared template files must not be modified for an individual job. Export will include the generated configuration and templates for the exported current snapshot.

## Compile page and settings

Keep the PDF as the main area and replace the current Preview/Saved/Links rail with a task-oriented rail: **Setup** (content and layout), **Versions**, and **Share**. The compile action and current preview status remain prominent. On narrow screens, use an accessible drawer or stacked panels, preserving access to the PDF and actions. Preserve existing version limits, permissions, archive behavior, link management, and job progress.

Setup groups:

- **Content:** include and exclude tags, with a visible matching-entry count and a clear empty-results state.
- **Sections:** toggle and reorder supported sections: title page, members, phase legend, table of contents, and entries. Keep dependencies valid: for example, hide the phase legend if unsupported by the selected content, and ensure the entries section remains present. Provide keyboard-accessible move controls and restore defaults.
- **Style:** choose from a small, explicitly supported set: page size, margins, font family/size, accent color, and table appearance. Define exact supported values against the existing template during implementation; do not expose options until they work. Preview updates on an explicit compile, with a clear indication when settings differ from the displayed PDF.

Save section and style choices per notebook, subject to existing notebook edit permissions; users without permission may inspect them. Define conflict handling for concurrent edits and clearly show save failures. Compile filters are per job initially, reset to include all eligible entries, and are shown with the compile request. Persisting filter presets is deferred. Older notebooks use defaults equivalent to the current layout. Shared links continue to reference a saved PDF, not mutable settings.

## Filtering contract

Tags are notebook-scoped entry metadata. Create, add, remove, and browse/filter tags without changing `hidden` semantics. Store a display name and a canonical normalized key; trim whitespace, compare case-insensitively, deduplicate, validate length/count, and define safe Unicode normalization in the shared contract. Tag changes follow existing entry authorization and concurrency rules; backup/import retains tags and old entries default to none.

For a compile, no include tags means all otherwise eligible entries, including untagged ones. When include tags are selected, an entry matches if it has **any** selected include tag. Exclude tags always win. Hidden, trashed, and template entries remain excluded even if tagged. Show the matching count and require an explicit decision for zero matching entries before starting a job. Apply the same rules on the server, not just the UI. Record selected filters and matching entry IDs with the job; evaluate authorization and selection when enqueueing, and define how existing content snapshot/version behavior is preserved rather than claiming a stronger snapshot than the system provides.

## Portable LaTeX source

Generate source from the same current notebook snapshot used for editable backup data, using the shared compile generation path. Include `main.tex`, `notebook.sty`, generated `.tex` files and configuration, referenced assets, permitted fonts and licenses, and build instructions, alongside saved PDFs. Identify the source as current at export time, not as the source for any saved PDF. Include template version and build requirements, with no secrets or unrelated assets. Verify a clean offline rebuild; do not promise byte-identical output.

## Delivery order

1. **Baseline and template ownership (#26; implemented):** the service owns the template, the submodule and obsolete website bundler are removed, and the website keeps its own fonts. PDF smoke checks remain available as a manual image build; GitHub CI does not run them.
2. **LuaLaTeX (#26; implemented, verify on integration):** the worker image, safety flags, smoke fixture, and relevant docs have been updated. Continue saving only PDFs; do not add historical source storage.
3. **Worker delivery (#96):** migrate compile, judge, and backup to the shared HTTP worker contract with Cloud Tasks behind Core's dispatch port. See the [migration plan](./issues/96-cloud-tasks-http-workers.md) for retries, BYOK, local development, and cutover. Backup dispatch remains disabled until its HTTP worker exists.
4. **Backup and restore (#36):** implement a dedicated async worker using the [proposed schema](./import-export-publication-schema.md), with Core enforcing authorization and job contracts. Export editable content, assets, saved PDFs, and current-state LaTeX; import only editable content and assets. Retain legacy ZIP import compatibility and test a clean offline source rebuild.
5. **Tables (#24):** render readable headers and wrapped columns, handle supported cell content and merged cells, and prevent silent clipping or content loss. Test multipage tables and wide/complex cells. Verify page-break behavior around row spans and decide an explicit, visible fallback/error for unsupported cases. Integrate table styling with the same template settings.
6. **Tags and compile filters (#27):** add validated entry metadata and UI, migration/defaults, API authorization, browsing filters, and server-side include/exclude selection. Preserve ordering and existing hidden/template/trash rules. Include tags in backup/import.
7. **Compile setup and persisted layout (shared scope across #24/#26/#27):** implement versioned settings, section selection/order, style controls, compile request/job snapshot, and the reorganized page. Ensure setup, version and share flows stay usable on mobile and with keyboard/screen readers.

Steps may be delivered incrementally on separate branches or pull requests; each independently releasable slice updates its feature, schema/API, architecture, ops, and user documentation as relevant. Agree the exact issue ownership of cross-cutting customization/source export before starting; these items are currently planned here under the existing issues rather than being silently considered complete when only an engine swap lands.

## Validation

- Unit and API tests for settings validation, TeX escaping, permissions, filter precedence, old-data defaults, tag normalization, and backup/import.
- Renderer fixtures and real LuaLaTeX integration tests for tables, formatting, Unicode/emoji, sections, and assets; inspect representative PDFs for layout/clipping in addition to automated checks.
- End-to-end tests for concurrent jobs with different settings, job failures, zero matches, saved versions, shared links, and backup export. Verify the current-state source rebuilds without app services or network.
- Clean checkout and Docker/CI builds without initialized submodules; confirm website fonts and existing exports still work. Verify desktop/mobile and keyboard accessibility of setup, versions and share.

## Explicitly deferred

Freeform graphical page editing, arbitrary uploaded templates or server-side TeX snippets, Markdown/HTML rendering, LaTeX re-import, multiple saved style presets, and external GitHub/S3 backup targets. Exported source can be edited locally without introducing arbitrary uploaded templates into the service.
