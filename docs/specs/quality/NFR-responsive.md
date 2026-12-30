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
- Notebook section nav: slim strip ≥ `md`; bottom bar &lt; `md` with Entries, Calendar, Compile, Judge, and a More menu for remaining sections, plus `safe-area-inset-bottom` (no duplicate top section strip on phone).
- Workspace shell (`NOTEBOOK_CONTENT_SHELL`): column flex with `min-w-0` / `overflow-hidden` so chrome and main never sit side-by-side.
- Explorer: full-screen list or overlay drawer on phone; the drawer slides and its backdrop fades unless reduced motion is requested, returning focus to its opener when closed. Larger viewports use a resizable, animated `PanelGroup` that keeps the entry editor mounted when the list collapses.
- Entry editor: the title and entry-list button have their own row on mobile, above the view and entry actions; the format toolbar pans horizontally (`FORMAT_TOOLBAR_*`); comments overlay as a drawer on narrow (`entryCommentsAsideClass`) instead of a fixed `w-72` rail.
- Layout class contracts live in `website/src/lib/notebook/mobileLayout.ts` (unit-tested).
- Calendar month, week agenda, and list views adapt to narrow screens.
- Compile / Share / Account shells tuned for narrow widths. Side rail collapse applies only on desktop, so a collapsed rail stays visible on narrow screens.
- Home organization and recent notebook names, organization notebook names, and member names and titles wrap within their rows instead of truncating on narrow screens.
- Notebook landing-page titles and subtitles wrap, including long unbroken names, within the space beside the entry sidebar.
- Home and organization notebook rows also wrap long unbroken names and subtitles without shrinking their icons or hiding the action menu.
- Entry, folder, team, rubric, grade, publication, Trash, calendar, access-picker, and chip labels wrap on narrow screens while retaining compact desktop rows. Long account setup keys also wrap.
- Mobile header breadcrumbs show the current location as a button that opens the full navigable path; organization and settings tab bars scroll horizontally and suppress vertical overflow. Phase picker menus stay inside the viewport and scroll within the available height; calendar navigation wraps without clipping the date.

## Verification

- Manual smoke matrix in [smoke-tests.md](../../guides/smoke-tests.md) (Mobile section).
- Spot-check iOS Safari and Chrome Android (or DevTools device mode) for home → notebook → entry → calendar → compile.
- Chromium checks with simulated API data covered home, teams, notebook explorer, Trash, Calendar, Judge, and Compile at 320 and 375 CSS pixels. The mobile breadcrumb and More menus were exercised at 320 and 375 pixels; a component fixture also checked phase-menu bounds at 320, 375, and 768 pixels. These do not replace a full-flow device smoke test.

## Gaps

- Soft-keyboard vs bottom tabs: `scroll-margin` + ContextMenu `visualViewport` clamp shipped; **manual device smoke** still required
- Coarse-pointer DnD feel (drag handles / long-press) not specially tuned
- Full signed-in device smoke and coarse-pointer drag behavior remain to be checked. The user accepted the current mobile layout; this validation gap remains documented after #38.
