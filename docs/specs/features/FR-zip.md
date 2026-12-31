# FR-zip: ZIP backup export/import

Status: current  
Related: [ADR-002](../../architecture/decisions/ADR-002-zip-lww-backup.md), [backup archive format](../../reference/backup-archive.md)

## Summary

ZIP export and import move notebook content, settings, and saved PDFs in and out of a notebook. The backup worker handles every archive. Import is a one-time operation and does not keep notebooks in sync.

## Actors and permissions

Anyone with notebook access can export, including from archived notebooks. Import requires write access; the menu offers it to admins.

## User-facing behavior

- **Export ZIP** in the notebook menu opens options: full notebook, selected entries and folders, or settings only (folders, phases, layout). Entry, multi-selection, and folder menus open the same dialog with that selection.
- Saved PDFs are included by default for full exports and unavailable otherwise. Generated source files are off by default.
- **Import ZIP** uploads the file and shows a preview of its contents and conflicts. Nothing changes until the user confirms.
- For a full archive the user imports everything or entries only. Entries-only imports keep the destination's name, title, and layout.
- Conflicting entries are copied (default), replaced, or skipped. Replacing an entry in Trash restores it.
- The user picks which saved PDFs to restore, up to the free version slots. Duplicates are disabled. Restored versions are labeled "Imported".
- A loading dialog and a pending notification appear immediately and show the worker's progress. The website waits up to 11 minutes.
- If job dispatch is unavailable, the user sees an error. There is no browser fallback.

## Acceptance criteria

- [x] Export → import restores entries and images, and the editor shows the imported content
- [x] Asset IDs are remapped, and links between copied entries follow the copies
- [x] Logo, phases, folders, and layout round-trip in a full export
- [x] Corrupt, unsupported, and newer archives are rejected
- [x] A failed import leaves the notebook unchanged
- [x] Access rules and share links are neither exported nor imported

## Data and APIs

- Worker: `services/backup`; Core: `routes/backup.ts`, `backup/applyImport.ts`
- Website: `components/notebook/BackupDialogs.tsx`, `lib/export/backup.ts`

## Non-goals

- GitHub push/pull; GitHub or S3 backup targets; multi-device sync
