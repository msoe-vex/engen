# Realtime collaboration

Related: [FR-entries-collab](../01-requirements/features/FR-entries-collab.md), [api-contracts](../03-reference/api-contracts.md), [diagrams](./diagrams.md) (system + collab sequence), [cloud UX plan Epic E](../01-requirements/plans/cloud-ux-hardening.md).

## Two channels

| Concern | Transport | Service | Store |
| --- | --- | --- | --- |
| Entry **body** (TipTap) | Hocuspocus / Yjs WSS | Collab | GCS (flush via Core) |
| Entry / notebook **metadata** | Core SSE (`GET …/notebooks/:id/events`) | Core | Firestore |
| Comment **anchors** | TipTap `commentAnchor` mark in Yjs | Collab | GCS (with body) |
| Comment **threads** | Core REST + SSE `comment.upserted` / `comment.deleted` | Core | Firestore |

Website does **not** open Firestore listeners. Collab does **not** own metadata fanout. Do **not** put entry/notebook metadata into Yjs.

## Document naming (body)

```
org:{orgId}:notebook:{notebookId}:entry:{entryId}
org:{orgId}:notebook:{notebookId}:entry:{entryId}:gen:{contentGeneration}
```

When a backup import replaces an entry, Core clears its Yjs state and sets a new `contentGeneration`. Core rejects loads, flushes, and content writes from an older generation with `410`, Collab closes those connections, and the website reopens the editor on the new name.

## Seeding from stored content

Imported, duplicated, and template-based entries start with TipTap JSON only. When the synced Yjs document is empty, the website fetches `GET …/content` and seeds the document before mirroring any content back (`website/src/lib/editor/seedCollabDoc.ts`). The seed uses a Yjs client ID derived from the content, so two clients seeding at once produce one copy. If loading fails, the editor stays closed and the stored content is untouched.

## Collab ownership

Collab uses a single active instance for the MVP. Core grants a 30-second Firestore lease to one instance at a time; Collab renews it every five seconds and stops accepting connections and exits if it loses coordination. Collab treats a lease as expired after half its duration, providing a 15-second margin for clock and network differences between Core instances. This assumes Core clocks stay within that margin. Terraform limits the revision to one instance, but the lease is still required because Cloud Run can temporarily overlap instances during scaling or deployments. A second instance waits in standby and refuses editor connections until it acquires the lease. This can briefly interrupt editing during restarts, deployments, or Core/Firestore outages.

Yjs flushes write a new GCS snapshot and then atomically update the entry's snapshot pointer in a Firestore transaction that checks the lease token and write sequence. A late write from an expired instance or an older snapshot cannot replace the current pointer. A successful flush removes the previous snapshot; a crash or failed transaction during a flush can leave an unreferenced object. A missing previously saved snapshot is a load error, not an empty document.

This is not offline editing: changes not yet flushed when a connection or instance fails may exist only in the open browser. Reconnection can recover local Yjs changes while that browser remains open; a refresh or close can discard them. Offline recovery remains [#49](https://github.com/msoe-vex/engen/issues/49).

## Body flow

```mermaid
sequenceDiagram
  participant Browser
  participant Collab as Collab_Hocuspocus
  participant Core
  participant GCS
  Browser->>Collab: WSS + auth token
  Collab->>Collab: Authorize notebook access
  Browser->>Collab: Yjs updates
  Collab->>Core: POST /internal/collab/flush
  Core->>GCS: TipTap JSON and/or Yjs blob
```

## Metadata flow

```mermaid
sequenceDiagram
  participant Browser
  participant Core
  participant FS as Firestore
  Browser->>Core: GET .../events (SSE + Bearer)
  Browser->>Core: PATCH entry / notebook
  Core->>FS: write
  Core-->>Browser: SSE entry.upserted / notebook.updated / entries.changed
  Note over Browser: NotebookShell applies delta (or refresh on entries.changed)
```

Core authorizes the SSE subscription the same way as REST (`canAccessNotebook`). Events are notebook-scoped. Website uses `fetch` + stream parser (EventSource cannot set `Authorization`).

## Notes

- Debounced flush from Collab → Core persists **Yjs** (source of truth for the editor reload path)
- Website mirrors TipTap JSON via `PUT …/entries/:id/content` after sync (compile, title-gen, `GET …/content`)
- Editor mounts only after Hocuspocus `synced` so an empty local fragment cannot race the GCS load
- Website densifies metadata for calendar/settings via `workspaceState` (not legacy store); today refreshed by full fetch — push replaces that for multi-client freshness
- Local smoke may set `COLLAB_AUTH_DISABLED=true` — never in production
