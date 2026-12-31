# FR-compile: LaTeX preview & server compile

Status: partial  
Related: [api-contracts jobs](../../reference/api-contracts.md), [ADR-006](../../architecture/decisions/ADR-006-compile-job.md), [FR-entries-collab](./FR-entries-collab.md)

## Summary

Per-entry LaTeX source preview and **server LuaLaTeX jobs** produce the notebook PDF. A successful compile updates the working draft preview. Saving a version copies that PDF into retained history (`latestExportId` + `latest.pdf` alias). Up to **`MAX_COMPILE_EXPORTS` (10)** versions are retained; at the limit, saving another version is blocked until an older PDF is deleted — [FR-public-notebook](./FR-public-notebook.md).

## Actors and permissions

Notebook accessors. Share-link publish/revoke: org admin/owner (from the Compile page).

## User-facing behavior

- Entry page: ViewToggle (editor / split / LaTeX) with live LaTeX source from the open doc
- `/…/compile` — full-height `CloudNotebookCompiler` with a Setup / Versions / Share rail and PDF preview
- Setup selects include/exclude tags, shows the matching-entry count, and edits saved layout: sections, page size, margins, font size, accent color, and table style. Enabled sections are listed in their compiled order, followed by disabled ones. Tag filters over the limits (20 tags, 40 characters each) show an inline message. Notebook accessors may inspect saved layout. Saving requires notebook edit permission; archived notebooks stay inspect-only. Unsaved layout must be saved before compile uses it. After a successful compile, the preview notes when saved layout or the current tag filters differ from the displayed PDF. Concurrent layout saves are last-write-wins and save failures are shown.
- Compile excludes templates, trashed entries, and entries flagged `hidden` (Hide from PDF). Tag filters are applied on the server: no include tags matches all eligible entries, any selected include tag matches, and exclude tags win. Zero matching entries require an explicit confirmation and do not consume the compile rate limit until the user confirms.
- Tables wrap cell content, bold headers, and support merged cells, in a lined or plain style. Tables over 12 rows can break across pages; tables with merged rows stay together. A table that cannot be laid out shows a visible notice in the PDF.
- Emoji and other missing glyphs fall back to a color emoji font.
- Compile preview does not consume a version slot. **Save as version** stores a permanent PDF.
- Versions restored from a [ZIP backup](./FR-zip.md) are labeled "Imported", use a slot, and never become the latest version automatically.
- Compile enqueues a notebook job (`type: compile`); progress via SSE `job.*` with short user-facing `status` / `detail`

## Acceptance criteria

- [x] Compile produces a downloadable PDF via server job
- [x] Successful compile updates the working draft; saving a version creates a retained export with `latestExportId`
- [x] At most 10 versions retained; further version saves blocked until a version is deleted
- [x] Compile uses the single compressed image assets (no quality/original picker)
- [x] Split / LaTeX modes update live from editor content + metadata
- [x] Server LuaLaTeX only — no in-browser BusyTeX / WASM fallback
- [x] Compile UI shows current-status-only progress (percent + single status line; no rolling stage log)

## Data and APIs

- `POST …/compile` or `POST …/jobs` `{ type: "compile" }`
- `GET …/exports` — retained versions (max 10); `PUT|GET|DELETE …/exports/:exportId/…`
- SSE `job.progress` | `job.done` | `job.failed` — progress may include `stage`, `detail`

## Server compile

- Compile page → Core job → Compose/Cloud Run worker [`services/compile`](../../../services/compile/README.md) → SSE ([ADR-006](../../architecture/decisions/ADR-006-compile-job.md))
- Local: include `compile` in Compose `up` (parity with prod) — required; there is no browser escape hatch

## Non-goals

- Running full TeX inside a Core request (timeouts / memory)
- In-browser BusyTeX / WASM TeX Live (removed; server LuaLaTeX only)
- Freeform page editing, uploaded templates or custom TeX, Markdown/HTML rendering, LaTeX re-import, and saved style or filter presets
