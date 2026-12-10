# Compile and backup modernization plan — #24, #26, #27, #36

Implementation is underway on `feat/compile-modernization`. Include [#36](https://github.com/msoe-vex/engen/issues/36) for the backup/import-export worker and publication artifacts.

**Progress:** The compile template and fonts now live in `services/compile/template`; the legacy submodule and unused website bundling script are removed. The worker uses LuaLaTeX with a color emoji fallback, and a PDF smoke fixture covers text, equations, images, emoji, and disabled shell escape. The current client backup uses `notebook.json`, preserves TipTap documents, and leaves destination permissions unchanged on import. The proposed backup manifest, archive writer, validation/staging reader, and job lease have initial tests; the writer/reader and lease are not connected to app routes or worker dispatch. Worker lifecycle, legacy-format handling in the worker, import application, expanded backup UI, tables, tags, and layout controls remain open.

## Direction

Keep the existing TipTap/Yjs document as the live source. Saved publications retain PDFs only. A notebook backup combines editable data, saved PDFs, and LaTeX generated from the current notebook state at export time. That LaTeX is not the historical source of a saved PDF and is a potentially lossy representation, not a promise of round-trip editing. The [backup and publication schema](./import-export-publication-schema.md) defines the proposed service boundary, archive, import behavior, and validation.

Move the supported `main.tex`, `notebook.sty`, and their required font assets from the `notebook` Git submodule into `services/compile` as versioned, immutable templates. Each job creates its own workspace and generates a validated configuration file and section composition from a snapshot of the notebook's settings. Never modify shared template files for a particular user or job. Export includes the generated configuration and templates for the exported current snapshot.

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

1. **Baseline and template ownership (#26):** inventory existing submodule consumers and licenses; establish representative PDF/source fixtures; copy only required assets, update worker and website font/build paths, Docker build contexts, website `bundle:template` if still needed, CI checkout, local setup and docs. Remove the Git submodule only after clean checkout/build checks pass. Keep website fonts available independently of a public LaTeX bundle if practical.
2. **LuaLaTeX (#26):** finish the worker image, safety checks, smoke fixtures and docs. Continue saving only PDFs; do not add historical source storage.
3. **Backup and restore (#36):** implement a dedicated async worker using the [proposed schema](./import-export-publication-schema.md), with Core enforcing authorization and job contracts. Export editable content, assets, saved PDFs, and current-state LaTeX; import only editable content and assets. Retain legacy ZIP import compatibility and test a clean offline source rebuild.
4. **Tables (#24):** render readable headers and wrapped columns, handle supported cell content and merged cells, and prevent silent clipping or content loss. Test multipage tables and wide/complex cells. Verify page-break behavior around row spans and decide an explicit, visible fallback/error for unsupported cases. Integrate table styling with the same template settings.
5. **Tags and compile filters (#27):** add validated entry metadata and UI, migration/defaults, API authorization, browsing filters, and server-side include/exclude selection. Preserve ordering and existing hidden/template/trash rules. Include tags in backup/import.
6. **Compile setup and persisted layout (shared scope across #24/#26/#27):** implement versioned settings, section selection/order, style controls, compile request/job snapshot, and the reorganized page. Ensure setup, version and share flows stay usable on mobile and with keyboard/screen readers.

Steps may be delivered incrementally on separate branches or pull requests; each independently releasable slice updates its feature, schema/API, architecture, ops, and user documentation as relevant. Agree the exact issue ownership of cross-cutting customization/source export before starting; these items are currently planned here under the existing issues rather than being silently considered complete when only an engine swap lands.

## Validation

- Unit and API tests for settings validation, TeX escaping, permissions, filter precedence, old-data defaults, tag normalization, and backup/import.
- Renderer fixtures and real LuaLaTeX integration tests for tables, formatting, Unicode/emoji, sections, and assets; inspect representative PDFs for layout/clipping in addition to automated checks.
- End-to-end tests for concurrent jobs with different settings, job failures, zero matches, saved versions, shared links, and backup export. Verify the current-state source rebuilds without app services or network.
- Clean checkout and Docker/CI builds without initialized submodules; confirm website fonts and existing exports still work. Verify desktop/mobile and keyboard accessibility of setup, versions and share.

## Explicitly deferred

Freeform graphical page editing, arbitrary uploaded templates or server-side TeX snippets, Markdown/HTML rendering, LaTeX re-import, multiple saved style presets, and external GitHub/S3 backup targets. Exported source can be edited locally without introducing arbitrary uploaded templates into the service.
