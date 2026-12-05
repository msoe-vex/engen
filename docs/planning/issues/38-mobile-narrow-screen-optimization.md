# #38 — Mobile & narrow-screen optimization

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/38
- **Status:** Open

## Details
Ensure scrollable containers/toolbars and prevent aggressive text truncation (`AB...`) across all pages.

## Implementation plan
- Let long names and member details wrap in core home, organization, and notebook lists.
- Audit the remaining pages and toolbars at phone widths, fixing clipped content and inaccessible controls.
- Verify the affected layouts and interactions at narrow widths, and update the responsive quality specification.
