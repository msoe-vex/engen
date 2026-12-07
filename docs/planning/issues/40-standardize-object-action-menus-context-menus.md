# #40 — Standardize object action menus & context menus

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/40
- **Status:** Implemented; awaiting closure review. A fresh interactive walkthrough of every menu has not been recorded.

Shared builders cover organization and notebook lists and headers, entry explorer/calendar/editor, entry and rubric Trash, contributors, and Judge. The member editor combines profile, role, and photo controls. Contributors are a credits list, not an access-role list. Asset management is outside this issue's scope. Actions may be omitted when redundant or unavailable on a surface: calendar date actions are additional, Open is omitted on an open object's header, and ZIP import is available in the notebook header where its file picker is mounted.

## Trashable interface

`Trashable` is a separate persisted-data interface implemented structurally by entry metadata, rubrics, grades, compiled publications, and phases. Its `deletedAt` timestamp identifies items in Trash. Each object's service handles its own restore and permanent cleanup; permanent-delete routes reject live objects. Trash can be filtered by type, name, and deletion date. Legacy trashed contributors remain accessible for recovery. See [FR-trash](../../specs/features/FR-trash.md) for lifecycle behavior.

## Plan
- Consolidate object actions and connect the same actions to their existing dropdown and context-menu surfaces, preserving permissions and confirmation flows.
- Cover action availability and destructive operations with tests; verify website checks.
- Update feature and API documentation. Leaving an organization requires allowing members to remove their own membership while retaining the last-owner guard.
- Add an opt-in Trashable lifecycle for entries, rubrics, grades, and compiled publications, with type-specific restore and purge behavior and a server-side requirement that purge only accepts trashed objects.
- Add Trash filters for object type, name, and deletion date. Preserve access to previously trashed legacy contributors and phases.
- Let form fields submit on Enter, keep Import ZIP in the notebook menu, omit redundant Open actions, and offer Undo after moving entries to Trash.
- Offer immediate Trash with Undo for rubrics, grades, and publications; disclose that publication Undo does not reverse share-link changes.
- Refresh the active Judge sidebar on rubric Trash and restore events; use shared publication actions with a shortcut to create a share link, and avoid unchanged blur saves and routine save notifications.
- Make phases trashable with Undo. Treat trashed phases as unavailable in pickers and validation; restore revalidates entries. Protect unsaved settings and verify lifecycle permissions and behavior.

## Details
Define a shared action/menu interface per object type across cards, sidebars, and headers. Use consistent actions and permission checks, while allowing each surface to omit unavailable or redundant actions.

### 1. Objects Needing Action & Context Menus
- **Organizations:** Open, Settings, People, Leave / Delete.
- **Notebooks:** Open, Rename / Setup, Duplicate / Export, Archive / Unarchive, Delete.
- **Entries:** Open, Rename, Toggle omit-from-compile, Duplicate, Move to Trash.
- **Org Members & Invites:** Edit member (Display name, Title, Role, Photo), Mark active / alumni, Remove; Resend / Revoke invite.
- **Notebook Contributors:** Edit user (open organization People), Remove from notebook.
- **Trash Items (Entries & Rubrics):** Restore, Delete permanently.
- **Judge Rubrics & Grades:** Run judge, Edit rubric, Delete rubric; View grade, Delete grade.

### 2. Shared Interface
- **Action builder per object type:** `get<Object>Actions(item, ctx) => MenuItem[]` returning standard `MenuItem` entries (`label`, `icon?`, `onSelect`, `disabled?`, `danger?`, `separator?`).
- **Shared menu wrappers:**
  - `DropdownMenu` (`...` button on cards, rows, and page headers)
  - `ContextMenu` (right-click on cards, rows, and sidebar items)
  - Both consume the exact same `MenuItem[]` array from the builder.

### 3. Where It Will Be Used
- **Cards & Grids:** Home/Org notebook cards, Rubric cards.
- **Sidebar & Explorer:** Notebook switcher, Entry explorer list, Calendar entry items.
- **Tables & Lists:** Org People (`people/page.tsx`), Notebook Contributors, Trash, Judge Grades.
- **Page Headers:** Notebook header, Entry editor header, Org header.

### 4. Org People Consolidation (`website/src/app/(app)/org/[orgId]/people/page.tsx`)
- Ensure alumni members have the exact same list items and action/menu options as active members.
- Consolidate row controls: keep rows display-only (avatar, name/email, title, role badge) with no inline action buttons/selects; put all actions in `DropdownMenu` + `ContextMenu` (**Edit member**, **Mark alumni / Mark active**, **Remove**); and combine Display name, Title, Role, and Photo upload/remove into the single **Edit member** modal (removing the separate Photo modal).
