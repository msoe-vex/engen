# Backup and publication schema — #36

This extends the [compile modernization plan](./compile-modernization.md). Implemented export uses this archive layout. When dispatch supports `backup.import`, the backup worker validates a new-format archive and applies editable content last-write-wins. Website import remains the fallback, including legacy ZIPs. Current product behavior is in [FR-zip](../specs/features/FR-zip.md) and [ADR-002](../architecture/decisions/ADR-002-zip-lww-backup.md).

The [handoff](./compile-modernization-handoff.md) records remaining Cloud Tasks cutover work. HTTP backup import is implemented. Compose uses HTTP dispatch; production Pub/Sub remains the default. Import stages assets and entry content, then publishes them with the metadata and job completion in one transaction, so a failed import leaves the notebook unchanged.

## Direction and service boundaries

Saved versions and share links continue to reference PDFs only. Do not store historical LaTeX or duplicate publication assets in storage. On backup export, generate LaTeX from the **current notebook snapshot** and include it with editable data and saved PDFs. It may differ from the content and settings used for any saved PDF; label it accordingly and never claim otherwise. LaTeX export is potentially lossy and is not the editable import format.

- **Compile worker / shared generation:** the existing template and renderer produce PDF workspaces; the backup workflow reuses the same source-generation logic for the exported snapshot. The implementation must decide the smallest practical way to share this logic without copying the template or rendering pipeline.
- **Core:** enforces notebook permissions, creates and tracks jobs, and provides narrow tenant-scoped access to required data. Public share links continue to expose only their selected PDFs.
- **Backup worker** (`services/backup`, proposed name): assembles backups and validates/imports editable content through authorized internal contracts. Use the HTTP worker contract and Cloud Tasks dispatch planned in [#96](./issues/96-cloud-tasks-http-workers.md), with bounded streaming or a job workspace; avoid unrestricted cross-tenant bucket access. Deploys default to Cloud Tasks; Pub/Sub remains available for rollback until that migration is verified.
- **Website:** requests jobs, reports progress and import scope, and downloads private, short-lived backup artifacts.

## Proposed ZIP layout

Use a separate archive format version from the notebook content schema version. This layout is illustrative; finalize versioning and compatibility before implementation.

```text
manifest.json
notebook.json                   # stable name; content schema version is inside
entries/<entry-id>.json         # TipTap documents
assets/index.json               # logical asset IDs mapped to blob hashes and types
assets/blobs/<sha256>.<ext>     # one copy per distinct byte sequence
publications/<version-id>/publication.json
publications/<version-id>/notebook.pdf
latex/main.tex                  # generated from the current exported snapshot
latex/notebook.sty
latex/latex/entries/...        # generated files referenced by main.tex
latex/fonts/...                 # including permitted font licenses
latex/README.txt
```

The new manifest contract in `packages/shared/src/backupManifest.ts` is separate from the legacy ZIP format:

```json
{
  "format": "engen-notebook-backup",
  "archiveVersion": 1,
  "notebookSchemaVersion": 5,
  "exportedAt": "2026-01-01T00:00:00Z",
  "notebook": "notebook.json",
  "entriesDirectory": "entries/",
  "assetsIndex": "assets/index.json",
  "latexDirectory": "latex/",
  "publications": ["publications/example/publication.json"]
}
```

Paths are relative ZIP paths, never cloud object keys. `publication.json` contains an archive-local ID, label, creation timestamp, PDF path, byte size, and checksum. No publication source path or source availability flag is needed. Manifest validation does not replace validation of ZIP paths, file content, limits or authorization.

Editable entries and the current LaTeX project reference shared assets by their content hash where their bytes are identical. The generated LaTeX paths must resolve to these shared files when the full ZIP is extracted. Preserve valid file extensions and a stable mapping; if the same logical asset has changed, include the distinct bytes needed by the exported snapshot. Do not deduplicate merely by asset ID. Shared fonts/templates can likewise be included once when build paths remain valid. A standalone extracted LaTeX folder would need its referenced shared files copied with it; provide clear instructions or a materialization helper only if standalone extraction becomes a product requirement.

Use `notebook.json` in the new format, with its content schema version inside the file or manifest. Existing import support for `notebook.v5.json`, `notebook.json`, and recognized older layouts must remain. Distinguish archive format version from the notebook schema version; reject unsupported future versions rather than silently parsing them as current.

The source project includes the generated configuration and templates, referenced assets, permitted fonts and licenses, and Linux/TeX build instructions. It must build without the app or network after documented TeX dependencies are installed. Record template and dependency versions where feasible; do not promise byte-identical PDF output. If a required component cannot be redistributed, disclose that prerequisite. Do not include credentials, internal object keys, signed URLs, share tokens, organization ACLs, or unrelated assets.

## Snapshot and import contract

Export must use one captured notebook snapshot for both editable data and LaTeX generation. Capture an explicit authorized list of saved PDF IDs; if storage cannot provide a fully point-in-time snapshot, document the exact guarantee. If a required saved PDF or snapshot asset is missing, fail with a clear error rather than silently creating an incomplete backup. Clarify comments, trash, and available asset variants before claiming they are backed up. The current cloud asset path uses the name `compressed`, but that does not guarantee a second original is stored or that bytes are always compressed.

Import supported new and legacy ZIPs into the chosen authorized notebook under existing last-write-wins semantics, remapping asset IDs and references. Restore editable metadata, TipTap documents, and referenced assets. PDFs and generated LaTeX remain in the downloaded archive: do not import or execute them, recreate saved publications or shares, or overwrite permissions. Before implementation, define collision and absent-entry behavior so destination data is not silently deleted.

Validate the manifest, editable metadata, content, required assets, hashes, counts, and schema versions before applying changes. Treat the ZIP as untrusted: reject path traversal, absolute or duplicate/conflicting paths, symlinks, unsupported encryption, invalid encodings, and excessive compressed/expanded sizes, file counts, per-file sizes, and nesting. Never execute LaTeX from an imported archive. Import stages assets and entry content, then publishes them with the metadata and job completion in one transaction, so a failed import leaves the notebook unchanged. Destination authorization is checked throughout the job, and temporary artifacts are cleaned up on completion, failure, expiry, and cancellation.

## Delivery and verification

1. Finalize the versioned archive contract, export snapshot semantics, supported object types, and import collision behavior. Add compatibility fixtures for old backups.
2. Implement the backup worker and export job, reusing compile source generation; stream the archive, share identical asset bytes, include saved PDFs and current-state source, and clearly label the source timestamp/snapshot.
3. Implement validated import jobs and existing legacy readers. Test path/size attacks, resource limits, partial failures, duplicate delivery, revocation, and tenant access.
4. Round-trip editable text, tags, images, and metadata. Test that imported backups do not restore PDFs or permissions, that saved PDFs remain unchanged by export, and that a clean environment can rebuild the included current-state LaTeX without app services or network.
5. Update product, API, data, architecture, security, deployment, and help docs. GitHub/S3 backup targets remain deferred.
