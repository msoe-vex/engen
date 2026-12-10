# #24 — Tables look horrible in compiled notebooks

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/24
- **Status:** Open

## Details
Improve LaTeX table rendering and styling in compiled PDFs (`services/compile` / `packages/shared` / `notebook.sty`).

## Plan and acceptance criteria

Follow the shared [compile modernization plan](../compile-modernization.md), including the LuaLaTeX baseline and template ownership. Preserve table content, render headers and wrapped cells legibly, and support the editor's merged cells with a defined fallback for unsupported cases. Cover wide, long, multipage, formatted and merged tables with renderer fixtures and real PDF tests. Expose only table styles that the template actually supports. Update the compile documentation when implemented.
