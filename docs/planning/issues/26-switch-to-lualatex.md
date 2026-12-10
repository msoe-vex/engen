# #26 — Switch LaTeX engine to LuaLaTeX

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/26
- **Status:** Open

## Details
Swap from XeLaTeX to LuaLaTeX so emojis render cleanly in compiled PDFs, and revisit `notebook.sty` / HTML-to-PDF customization.

## Plan and acceptance criteria

Follow the shared [compile modernization plan](../compile-modernization.md): move supported templates and fonts into the compile service, remove the legacy submodule after migrating every consumer, and use LuaLaTeX with the existing isolation and no-shell-escape protections. Verify real Unicode, emoji, fonts, images and equations; select and test appropriate emoji font support instead of assuming an engine change is sufficient. Defer portable source ZIPs and clean-environment rebuild verification to the planned backup/import-export service (#36). Support per-notebook section order and validated style settings through per-job configuration, and reorganize the compile page while preserving version and share workflows. Update affected build, operational, API, architecture and user docs.
