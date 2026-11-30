# #31 — Mobile notebook page view is broken

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/31
- **Priority:** P0
- **Status:** Open

## Problem
The notebook editor/page view is broken on mobile/narrow screens (`375px`–`640px`).

## Scope
- Audit `website/src/components/shell/NotebookShell.tsx`, `NotebookSideRail.tsx`, `NotebookFormatToolbar.tsx`, and `CollaborativeEntryEditor.tsx`.
- Ensure toolbars scroll horizontally instead of overflowing, entry list drawer opens/closes cleanly, and editor viewport fits without horizontal page scroll.

## Acceptance Criteria
- [ ] Notebook page, entry editor, and toolbar are usable at `375px` width.
- [ ] No overlapping panels or clipped controls.
