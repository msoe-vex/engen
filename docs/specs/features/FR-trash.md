# FR-trash: Recoverable notebook objects

Status: current  
Related: [FR-explorer](./FR-explorer.md), [schema](../../reference/schema.md), [api-contracts](../../reference/api-contracts.md)

## Summary

Entries, rubrics, grades, saved compiled publications, and phases implement the shared `Trashable` data interface (`deletedAt` is an ISO timestamp, or null/absent while active). Each type has its own cleanup and restore behavior. Permanent deletion requires an existing Trash marker. Legacy trashed contributors remain recoverable; new contributor removal is outside this interface.

## Actors and permissions

Notebook writers may trash, restore, and purge entries, rubrics, grades, and publications; phase management requires an organization administrator or owner. Archived notebooks are read-only. The Compile interface exposes publication management to administrators.

## User-facing behavior

- Entries, rubrics, completed or failed grades, and compiled publications move to Trash without a confirmation. A notification offers Undo for items successfully moved, including partial bulk operations.
- Saved phases move to Trash immediately with Undo. Save pending notebook settings changes first. Unsaved phases are removed from the draft and can be undone.
- Trashed phases are unavailable in pickers and entries referencing them are invalid, even if no active phases remain. Restoring a phase revalidates those entries; purging it leaves the references invalid until changed.
- The Judge sidebar refreshes when a rubric is moved to Trash or restored, including when Undo is used after navigating away from the rubric.
- Trashed entries and rubrics expose Restore and Delete permanently through the same overflow and right-click menus; actions are unavailable while the notebook is archived.
- `/orgs/:orgId/notebooks/:notebookId/trash` — filter by type, name, and deletion-date range; Restore; Delete forever; Empty trash. Empty trash includes items hidden by filters.
- Notebook section nav includes **Trash**
- Opening a trashed entry URL shows restore / open Trash (editor disabled). Trashing the currently open entry shows a transition until navigation; failed operations return to the entry.
- Trashed entries hidden from explorer, calendar/compile metadata, and ZIP export
- Trashing a publication updates the active/latest version and existing links as version deletion did; its notification explains that Undo restores the PDF but does not republish it or undo link changes. Trashed publications do not count toward the saved-version limit, and restoring one is allowed even if that temporarily exceeds the limit. Running grades cannot be trashed until their job completes.
- Permanent purge removes entry TipTap/Yjs and metadata, rubric source and metadata, grade metadata, or publication PDF and metadata.

## Acceptance criteria

- [ ] Delete entry → disappears from explorer, appears in Trash with content intact
- [ ] Delete rubric → disappears from Judge list, appears in Trash
- [ ] Restore → back in explorer / Judge (if that folder was deleted, Core has already rewritten `folderId` to the promote target / root)
- [ ] Delete forever / Empty trash → entry/rubric gone; content not recoverable
- [ ] ZIP export omits trashed entries
- [x] Soft-deleted contributor disappears from credits UI; restore / purge from Trash
- [x] Trashed phases disappear from pickers, invalidate entries that reference them, and can be restored or purged from Trash.

## Data and APIs

- The `Trashable` interface is a data contract; type-specific routes implement lifecycle operations. Entry, rubric, grade, and publication records have `deletedAt?: string | null` (ISO).
- `DELETE …/entries/:id` — soft-delete; `POST …/restore`; `DELETE …/permanent`
- `DELETE …/rubrics/:id` — soft-delete; `POST …/restore`; `DELETE …/permanent`
- `GET …/rubrics?trashed=1` — trashed rubrics only
- Grades and exports use `GET …?trashed=1`, `DELETE …/:id` to trash, `POST …/:id/restore`, and `DELETE …/:id/permanent` to purge. Permanent deletion of a live object returns 409.
- `GET …/members?trashed=1`; `DELETE …/members/:id` soft; `POST …/restore`; `DELETE …/permanent`
- Phases: `DELETE …/phases/:id` moves to Trash, `POST …/phases/:id/restore` restores, and `DELETE …/phases/:id/permanent` purges. Notebook settings updates cannot remove phases or change their Trash state.

## Non-goals

- Folder trash (folders promote children on delete)
- Automatic purge after N days (future)
- Server-side snapshots / event log (separate)
