# Compile modernization plan — #24, #26, #27

Implementation is underway on `feat/compile-modernization`. [#36](https://github.com/msoe-vex/engen/issues/36) remains separate and deferred.

**Progress:** The compile template and fonts now live in `services/compile/template`; the legacy submodule and unused website bundling script are removed. The worker still uses XeLaTeX; the engine change, source export, tables, tags, and layout controls remain open.

## Direction

Keep the existing TipTap/Yjs document as the live source. Generate LaTeX for server-side PDF compilation, and offer a self-contained LaTeX source download for portability and manual customization. Keep the existing JSON ZIP backup for restoring data; a rendered LaTeX export is a separate, potentially lossy representation and is not a replacement for backup or a promise of round-trip editing.

Move the supported `main.tex`, `notebook.sty`, and their required font assets from the `notebook` Git submodule into `services/compile` as versioned, immutable templates. Each job creates its own workspace and generates a validated configuration file and section composition from a snapshot of the notebook's settings. Never modify shared template files for a particular user or job. The exported source contains the actual generated configuration and templates used for that compile, not just settings that require the website.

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

## Portable LaTeX download

Offer a source ZIP for the selected compile with `main.tex`, `notebook.sty`, generated `.tex` files and config, needed images/assets with usable file extensions, font files where licenses permit, license notices, a manifest (template version, engine and package requirements, selection), and a README with Linux/TeX Live build instructions. No secrets, private service URLs, or unrelated assets. Compile the exported ZIP in a clean environment without the app or network, and compare its content with the corresponding PDF. If exact reproducibility needs an image or pinned TeX distribution, document it; do not promise byte-identical PDF output. Decide during implementation whether to store the source alongside each saved PDF or generate it from a captured immutable input; never silently export current notebook content as the source of an older PDF.

## Delivery order

1. **Baseline and template ownership (#26):** inventory existing submodule consumers and licenses; establish representative PDF/source fixtures; copy only required assets, update worker and website font/build paths, Docker build contexts, website `bundle:template` if still needed, CI checkout, local setup and docs. Remove the Git submodule only after clean checkout/build checks pass. Keep website fonts available independently of a public LaTeX bundle if practical.
2. **LuaLaTeX and source export (#26):** update the worker image, command, pass count, environment settings, job stages, logs, security tests, deployment/runbooks, and docs. Preserve `-no-shell-escape` and existing isolation. Test real Unicode, formulas, images, and emoji; select and license an appropriate font and rendering setup. Engine change alone does not guarantee glyphs or color emoji. Implement the source ZIP and clean-machine rebuild check.
3. **Tables (#24):** render readable headers and wrapped columns, handle supported cell content and merged cells, and prevent silent clipping or content loss. Test multipage tables and wide/complex cells. Verify page-break behavior around row spans and decide an explicit, visible fallback/error for unsupported cases. Integrate table styling with the same template settings.
4. **Tags and compile filters (#27):** add validated entry metadata and UI, migration/defaults, API authorization, browsing filters, and server-side include/exclude selection. Preserve ordering and existing hidden/template/trash rules. Include tags in backup/import.
5. **Compile setup and persisted layout (shared scope across #24/#26/#27):** implement versioned settings, section selection/order, style controls, compile request/job snapshot, source ZIP integration, and the reorganized page. Ensure setup, version and share flows stay usable on mobile and with keyboard/screen readers.

Steps may be delivered incrementally on separate branches or pull requests; each independently releasable slice updates its feature, schema/API, architecture, ops, and user documentation as relevant. Agree the exact issue ownership of cross-cutting customization/source export before starting; these items are currently planned here under the existing issues rather than being silently considered complete when only an engine swap lands.

## Validation

- Unit and API tests for settings validation, TeX escaping, permissions, filter precedence, old-data defaults, tag normalization, and backup/import.
- Renderer fixtures and real LuaLaTeX integration tests for tables, formatting, Unicode/emoji, sections, and assets; inspect representative PDFs for layout/clipping in addition to automated checks.
- End-to-end compile tests for concurrent jobs with different settings, job failures, zero matches, saved versions, shared links, and source download. Verify the source ZIP rebuilds without app services or network.
- Clean checkout and Docker/CI builds without initialized submodules; confirm website fonts and existing exports still work. Verify desktop/mobile and keyboard accessibility of setup, versions and share.

## Explicitly deferred

Freeform graphical page editing, arbitrary uploaded templates or server-side TeX snippets, Markdown/HTML rendering, LaTeX re-import, multiple saved style presets, and #36's backup worker. A source ZIP can be edited locally without introducing arbitrary TeX execution into the service.
