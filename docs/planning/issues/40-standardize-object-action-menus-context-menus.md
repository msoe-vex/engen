# #40 — Standardize object action menus & context menus

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/40
- **Status:** Done

## Details
Define a shared action/menu interface per object type across cards, sidebars, and headers so every surface renders the exact same options for a given object and permission level.

### 1. Objects Needing Action & Context Menus
- **Organizations:** Open, Settings, People, Leave / Delete.
- **Notebooks:** Open, Rename / Setup, Duplicate / Export, Archive / Unarchive, Delete.
- **Entries:** Open, Rename, Toggle omit-from-compile, Duplicate, Move to Trash.
- **Org Members & Invites:** Edit member (Display name, Title, Role, Photo), Mark active / alumni, Remove; Resend / Revoke invite.
- **Notebook Members:** Change role, Remove from notebook.
- **Assets / Files:** Preview, Copy link / Insert, Rename, Delete.
- **Trash Items (Entries & Rubrics):** Restore, Delete permanently.
- **Judge Rubrics & Grades:** Run judge, Edit rubric, Delete rubric; View grade, Delete grade.

### 2. Shared Interface
- **Action builder per object type:** `get<Object>Actions(item, ctx) => MenuItem[]` returning standard `MenuItem` entries (`label`, `icon?`, `onSelect`, `disabled?`, `danger?`, `separator?`).
- **Shared menu wrappers:**
  - `DropdownMenu` (`...` button on cards, rows, and page headers)
  - `ContextMenu` (right-click on cards, rows, and sidebar items)
  - Both consume the exact same `MenuItem[]` array from the builder.

### 3. Where It Will Be Used
- **Cards & Grids:** Home/Org notebook cards, Rubric cards, Asset gallery items.
- **Sidebar & Explorer:** Notebook switcher, Entry explorer list, Calendar entry items.
- **Tables & Lists:** Org People (`people/page.tsx`), Notebook Members, Trash, Judge Grades.
- **Page Headers:** Notebook header, Entry editor header, Org header.

### 4. Org People Consolidation (`website/src/app/(app)/org/[orgId]/people/page.tsx`)
- Ensure alumni members have the exact same list items and action/menu options as active members.
- Consolidate row controls: keep rows display-only (avatar, name/email, title, role badge) with no inline action buttons/selects; put all actions in `DropdownMenu` + `ContextMenu` (**Edit member**, **Mark alumni / Mark active**, **Remove**); and combine Display name, Title, Role, and Photo upload/remove into the single **Edit member** modal (removing the separate Photo modal).
