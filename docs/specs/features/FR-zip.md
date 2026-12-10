# FR-zip: ZIP backup export/import

Status: current  
Related: [ADR-002](../../02-architecture/decisions/ADR-002-zip-lww-backup.md)

## Summary

v5 ZIP export/import round-trips notebook metadata, TipTap content, folders/phases/members, and asset bytes. Import remaps asset IDs. **Last-write-wins**—not a sync protocol.

New ZIPs store notebook metadata in `notebook.json`; import also accepts the older `notebook.v5.json` and legacy `data/notebook.json` names. Entry documents retain their TipTap `doc` wrapper on import. Saved PDFs and generated LaTeX are not yet included; the planned expanded backup format is tracked in [#36](../../planning/import-export-publication-schema.md).

ZIP export omits notebook access rules, and importing a ZIP does not change the destination notebook's access rules.

## Actors and permissions

Notebook accessors (overflow menu).

## User-facing behavior

- Export ZIP / Import ZIP from workspace chrome
- Import applies LWW to the open notebook

## Acceptance criteria

- [ ] Export → wipe/recreate or clear → import restores entries + images
- [ ] Asset IDs remapped; TipTap image refs updated
- [ ] Logo / phases / folders included when present

## Data and APIs

- Client: `zipV5.ts`, `zipAssets.ts`
- Shared migrate helpers in `@engineering-notebook/shared`

## Non-goals

- GitHub push/pull; multi-device sync conflict UI
