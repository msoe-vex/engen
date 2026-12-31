# ADR-002: ZIP as backup (not sync)

Status: accepted, amended 2026-12  
Date: 2026-10

## Context

Users need offline portability and migration between environments without restoring GitHub as a sync backend.

## Decision

**ZIP export/import** is the backup and bridge format. It is not a CRDT sync protocol and does not replace Core/Collab.

The dedicated backup worker runs every export and import as an async job, including legacy archives. One implementation validates archives, and large files move directly to and from storage through signed URLs.

Import originally overwrote matching entries (last-write-wins). It now previews the archive first and lets the user copy, replace, or skip conflicting entries. Copying is the default so an import does not destroy work by accident.

Saved versions stay PDF-only. A full backup can include them, and users can choose which to restore. Restored PDFs are marked as imported, get new IDs, carry no share links, and never become the latest version automatically, because their contents were not produced by this notebook. Generated source is an optional extra for use outside the app and is never imported.

## Consequences

- Product copy and docs must say “backup,” not “sync”
- Import and export depend on job dispatch; without it they fail with an error
- Feature requirements: [FR-zip](../../specs/features/FR-zip.md); format: [backup archive](../../reference/backup-archive.md)

## Alternatives considered

- GitHub round-trip as backup — rejected (reintroduces OAuth and merge semantics)
- Bidirectional realtime sync to external stores — out of scope
- Browser fallback when dispatch is down — removed (two importers with different behavior)
