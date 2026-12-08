# #39 — Standardize Entry, Compile, and Judge sidebars

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/39
- **Priority:** P3
- **Status:** Open

## Scope
- Keep the overall styling and default width of the **Entry Explorer** sidebar across all 3 pages (`Entries`, `Compile`, `Judge`).
- Adopt the **Compile** sidebar's header chips for all 3:
  - **Entries:** `Entries`, `Templates` (and optional `Comments` tab).
  - **Compile:** `Preview`, `Saved`, `Links`.
  - **Judge:** `Rubrics`, `Grades`.
- Remove redundant `Compile` and `Judge` headings from the sidebar.
- Support consistent inline renaming for entries, publications, links, rubrics, and grades.

## Implementation plan
- Share the sidebar tab and inline rename controls across the three views, preserving existing filters, actions, and keyboard behavior.
- Align rail widths and replace the Judge list headings with Rubrics and Grades tabs.
- Add any missing rename API support, validate and test it, then update the explorer, compilation, and judging documentation.

## Progress
- Shared sidebar tabs now cover Entries/Templates, Preview/Saved/Links, and Rubrics/Grades. Compile and Judge use the Entry Explorer's proportional default width, retaining their per-page saved widths.
- Entry, publication, share-link, rubric, and grade names use the same inline editor. Grades store an optional separate display name; Core validates rename requests and preserves the original rubric name.
- Validation: website and Core test suites, TypeScript checks, and targeted website lint pass. A signed-in interactive smoke test remains to be performed.
- Judge overview route parsing accepts the existing singular paths with or without a trailing slash so Rubrics and Grades tabs select the correct view.
- The sidebar tab row contains only tabs and the collapse control; other controls sit below it. Compile and Judge no longer repeat their visible section titles.
