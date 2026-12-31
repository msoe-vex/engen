# Backup archive format

The backup worker (`services/backup`) writes and reads every notebook ZIP. The contract is in `packages/shared/src/backupManifest.ts`. User behavior is in [FR-zip](../specs/features/FR-zip.md), and the endpoints are in [api-contracts](./api-contracts.md).

```text
notebook.json                   # archive header, notebook metadata, asset index, publications
entries/<entry-id>.json         # TipTap documents
assets/blobs/<sha256>.<ext>     # one copy per distinct byte sequence
publications/<id>/notebook.pdf  # optional
latex/                          # optional generated source
  main.tex, notebook.sty, latex/..., fonts/..., README.txt
```

## `notebook.json`

Besides the v5 notebook fields (without access rules), it holds:

| Field | Meaning |
| --- | --- |
| `format` | `engen-notebook-backup` |
| `archiveVersion` | `2`. Newer versions are rejected. |
| `exportedAt` | ISO timestamp |
| `scope` | `full`, `entries`, or `settings` |
| `assets` | Asset ID → `{ path, sha256, byteSize, contentType }` |
| `publications` | List of `{ id, label?, createdAt, pdf: { path, sha256, byteSize } }` |

## Older archives

- Version 1 archives keep the header in `manifest.json`, the asset index in `assets/index.json`, and each publication in `publications/<id>/publication.json`.
- Legacy ZIPs written by the browser have no `format` marker. The worker reads `notebook.json`, `notebook.v5.json`, or `data/notebook.json`, converts v4 and v5 data (`services/backup/src/legacy.ts`), and validates it like any other archive. A legacy image whose file is missing fails the import.

## Export

| Scope | Contents |
| --- | --- |
| `full` | Everything editable. Saved PDFs by default. |
| `entries` | Chosen entries and folder subtrees, with their images, parent folders, and phases. |
| `settings` | Folders, phases, and compile settings. |

- Generated source is off by default and unavailable for `settings`. It comes from the same snapshot as the editable data, uses the compile worker's workspace builder, and may differ from any saved PDF. It references assets through `../assets`, so the whole archive must stay extracted to rebuild it.
- Trashed entries and members are omitted. Only referenced assets are included.
- A missing asset, invalid entry content, or invalid PDF fails the export.
- Limits: 64 MiB per item, 16 MiB per JSON file, 1 GiB total, 10,000 entries, 50,000 files, and 1,000 publications.

## Import

Import runs as two `backup.import` jobs. The `preview` phase validates the whole archive and reports its contents and conflicts. The `apply` phase validates it again, stages blobs, and publishes everything with job completion in one transaction.

- `mode: "all"` on a full archive replaces name, title, subtitle, logo, and compile settings, merges folders and phases, and adds missing members. `mode: "entries"`, and every `entries` archive, adds only missing folders and phases. A `settings` archive merges folders and phases and replaces compile settings.
- `conflict` decides what happens when an entry ID already exists, including in Trash. `copy` (default) gives the entry and its blocks new IDs, appends "(copy)", and updates links between imported entries. `replace` overwrites the entry, restores it from Trash, and sets a new `contentGeneration` ([realtime](../architecture/realtime.md)). `skip` keeps the existing entry.
- Assets always get new IDs. Destination entries absent from the archive are kept.
- `publicationIds` selects PDFs to restore. Each must start with `%PDF-`, end with `%%EOF`, and be at most 64 MiB. Restored versions get new IDs and `imported: true`, count toward the 10-version limit, and never become `latestExportId` automatically. A PDF matching an existing version by ID or digest is skipped.
- Generated source, share links, and access rules are never imported.
