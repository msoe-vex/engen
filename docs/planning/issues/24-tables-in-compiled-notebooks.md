# #24 — Tables look horrible in compiled notebooks

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/24
- **Status:** Open

## Details
Improve LaTeX table rendering and styling in compiled PDFs (`services/compile` / `packages/shared` / `notebook.sty`).

## Plan and acceptance criteria

Follow the shared [compile modernization plan](../compile-modernization.md), including the LuaLaTeX baseline and template ownership. Implemented rendering wraps columns, bolds headers, supports colspan/rowspan, uses a long table after 12 rows, and keeps merged-row tables in a floating table so row spans are not split across pages. Lined and plain table styles are available in compile setup. Keep this issue open until the broader modernization branch is reviewed and merged.
