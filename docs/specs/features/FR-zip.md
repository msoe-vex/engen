# FR-zip: ZIP backup export/import

Status: current  
Related: [ADR-002](../../02-architecture/decisions/ADR-002-zip-lww-backup.md)

## Summary

v5 ZIP export/import round-trips notebook metadata, TipTap content, folders/phases/members, and asset bytes. Import remaps asset IDs. **Last-write-wins**—not a sync protocol.

New ZIPs store notebook metadata in `notebook.json`; import also accepts the older `notebook.v5.json` and legacy `data/notebook.json` names. Entry documents retain their TipTap `doc` wrapper on import. When backup dispatch is available, export uses the backup worker and includes hashed assets, saved PDFs, and current-snapshot source. New-format import then uses the backup worker: the archive is validated before any destination write, assets are remapped, and matching entries are overwritten last-write-wins. Import stages assets and entry content, then publishes them with the metadata and job completion in one transaction, so a failed import leaves the notebook unchanged. Destination entries missing from the archive are kept. Otherwise Core returns 503 without consuming the compile/backup rate limit, and the website writes or reads the existing client ZIP, including legacy archives. Import restores editable metadata, tags, TipTap content, compile settings, and assets. It does not restore PDFs, generated source, shares, or permissions.

ZIP export omits notebook access rules, and importing a ZIP does not change the destination notebook's access rules.

## Actors and permissions

Notebook accessors (overflow menu).

## User-facing behavior

- Export ZIP / Import ZIP from workspace chrome
- Worker export and new-format import show a pending notification until the job finishes, then a success or error notification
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
