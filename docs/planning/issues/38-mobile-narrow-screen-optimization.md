# #38 — Mobile & narrow-screen optimization

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/38
- **Status:** Open

## Details
Ensure scrollable containers/toolbars and prevent aggressive text truncation (`AB...`) across all pages.

## Implementation plan
- Let long names and member details wrap in core home, organization, and notebook lists.
- Audit the remaining pages and toolbars at phone widths, fixing clipped content and inaccessible controls.
- Verify the affected layouts and interactions at narrow widths, and update the responsive quality specification.

## Progress

Primary lists and labels now wrap on phones, including Trash, teams, access pickers, calendar, Judge, and publications. Mobile explorer and sidebar rows can grow with their labels; the bottom bar keeps four primary sections visible and puts the rest in More, and tapping the current breadcrumb opens the full navigable path. Calendar controls wrap without clipping, and the phase menu is bounded to the viewport. The responsive specification and automated layout checks are updated. Chromium checks with simulated API data covered home, teams, explorer, Trash, Calendar, Judge, and Compile at 320 and 375 pixels; the breadcrumb and More menus were exercised at both widths. A full signed-in device smoke, including coarse-pointer drag and the soft keyboard, remains outstanding.

Home and organization notebook lists share a shrinkable row layout and show authenticated notebook or organization logos when available, with icon fallbacks. Mocked Chromium checks at 320 and 375 pixels cover long unbroken names, image loading, and failed-image fallback without screenshots.
