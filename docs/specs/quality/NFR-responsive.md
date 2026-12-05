# NFR-responsive: Responsive & mobile usability

Status: partial  
Related: [NFR-accessibility](./NFR-accessibility.md), FR-notebooks, FR-explorer, FR-entries-collab, FR-schedule

## Requirement

- Primary signed-in flows are usable on a phone-width viewport (~375px CSS) without horizontal page scrolling.
- Touch targets for primary actions are large enough for coarse pointers (aim ≥44×44px CSS).
- Fixed chrome (top bar, notebook bottom tabs on narrow) respects `safe-area-inset-*` and does not permanently cover focused content.
- Layout modes follow the breakpoint contract below (phone &lt; `md` / tablet+desktop ≥ `md`).

## Current implementation

- `useNarrowViewport()` (`max-width: 767px`) shared hook.
- Notebook section nav: slim strip ≥ `md`; bottom tab bar &lt; `md` with `safe-area-inset-bottom` (no duplicate top section strip on phone).
- Workspace shell (`NOTEBOOK_CONTENT_SHELL`): column flex with `min-w-0` / `overflow-hidden` so chrome and main never sit side-by-side.
- Explorer: full-screen list or overlay drawer on phone; resizable `PanelGroup` on larger viewports.
- Entry editor: format toolbar pans horizontally (`FORMAT_TOOLBAR_*`); comments overlay as a drawer on narrow (`entryCommentsAsideClass`) instead of a fixed `w-72` rail.
- Layout class contracts live in `website/src/lib/notebook/mobileLayout.ts` (unit-tested).
- Calendar week mode on narrow (existing `matchMedia`).
- Compile / Share / Account shells tuned for narrow widths.
- Home organization and recent notebook names, organization notebook names, and member names and titles wrap within their rows instead of truncating on narrow screens.

## Verification

- Manual smoke matrix in [smoke-tests.md](../../04-guides/smoke-tests.md) (Mobile section).
- Spot-check iOS Safari and Chrome Android (or DevTools device mode) for home → notebook → entry → calendar → compile.

## Gaps

- Soft-keyboard vs bottom tabs: `scroll-margin` + ContextMenu `visualViewport` clamp shipped; **manual device smoke** still required
- Coarse-pointer DnD feel (drag handles / long-press) not specially tuned
- Broader mobile polish tracked under P3 [#38](https://github.com/msoe-vex/engen/issues/38). Backlog: [backlog.md](../../planning/backlog.md).
