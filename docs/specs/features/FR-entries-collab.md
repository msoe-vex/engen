# FR-entries-collab: Entries & collaborative editing

Status: partial  
Related: [realtime](../../02-architecture/realtime.md), [ADR-001](../../02-architecture/decisions/ADR-001-gcp-only-sync.md), [cloud UX plan](../plans/cloud-ux-hardening.md)

## Summary

Entries store **metadata** in Firestore and TipTap/Yjs bodies in GCS. Multiple users edit bodies via Hocuspocus. Metadata patches go through Core REST; other clients receive updates over Core **SSE** (`…/events`). Images use returned `asset.id`; `assetIds` / `usedBy` stay consistent. Binary uploads are capped at **64 MiB** (`MAX_UPLOAD_BYTES` / `BODY_LIMIT_BYTES`).

## Actors and permissions

Anyone with notebook access may create/edit/delete entries (subject to future finer ACLs).

## User-facing behavior

- `/…/entries/:entryId` — title, authors chips, phase picker (icon+color), collab editor + format toolbar; sidebar highlight + header meta paint immediately on open while collab content syncs (editor skeleton)
- View modes: editor / split / LaTeX with live source preview from current doc + metadata; **no split on phone** (&lt; `md`). Collab editor stays mounted in LaTeX-only (panel collapsed) so the WebSocket and live preview keep updating. In split, double-click the resize handle to reset 50/50.
- Format toolbar uses a thin horizontal scrollbar when controls overflow.
- Embedded resources (image / table / code / equation): **title required**, **caption/description optional** (empty captions do not create validation issues).
- Phone: date/phase/authors behind a disclosure; list drawer control in entry chrome
- Entry meta (date/phase/authors) toggles via chevron; starts collapsed on phone, open on desktop
- Saving indicator on metadata patches; optimistic sidebar updates; Core SSE keeps other sessions fresh
- Previously synchronized entry bodies use account-scoped browser recovery storage. The editor distinguishes a completed local write from server durability; the latter requires both a matching Collab snapshot acknowledgement and a successful content mirror. Metadata edits, comments, and uploads still require a connection.
- Local recovery is unencrypted. Explicit sign-out waits for open editors to flush, then offers to keep or discard pending data and removes synced copies. Pending recovery files can be downloaded from Account. Session expiry retains local data. Browser storage can be cleared or evicted; account scoping is not protection from someone with access to the browser profile.
- In production, previously visited entry shells and static assets are cached for offline reopening. Offline recovery requires browser IndexedDB, service workers, and Web Locks; unsupported or failed storage is reported. The full browser-restart flow still needs end-to-end verification across supported browsers.
- Presence via collab WebSocket: the entry header shows connection status and one indicator per other user, with a selectable list of names and a reconnect action when needed. Organization member images are loaded through authenticated asset URLs when available; otherwise initials are shown. Presence without a user ID remains separate per connection. Recognized local development tokens identify their user without publishing the token or email; collaborators are grouped by user ID and other tabs of the current user are excluded. Each connection keeps its own TipTap caret and selection; caret names appear above the header on hover or a brief touch.
- Entry **comments** — TipTap anchors + MetadataStore threads; see [FR-comments](./FR-comments.md)
- Validation on content flush; metadata-field revalidation when notebook phases change (Core), gated by `shouldResyncValidationOnPhaseChange`:
  - **Entry meta changed** → resync that entry only (on PATCH)
  - **Phases `0 → N` or any phase removed** (including soft-delete) → await resync of all entries before PATCH returns (so Settings save + refresh see explorer warnings)
  - **Phase reorder or `N → N+1` add** → no notebook-wide resync
  - Soft-deleted phases do not count toward “phase required”
- Toasts on asset upload failure and other transient outcomes
- Images lazy-load near viewport (`IntersectionObserver`); `cloud:{assetId}` resolves via signed URL + session cache on first visible fetch
- Title GenAI when GenAI enabled — see [FR-genai-judge](./FR-genai-judge.md)

## Acceptance criteria

- [ ] Insert image → reload → image still loads (`asset.id` in TipTap, not pre-UUID)
- [ ] Image under 64 MiB uploads; over-limit shows toast (no silent skip)
- [ ] Two clients can edit same entry body over WSS; flush persists TipTap/Yjs
- [ ] Two clients: metadata change in one updates sidebar/header in the other via SSE
- [x] Create entry seeds authors from Account → Preferences default authors (not last-edited entry)
- [ ] Delete entry removes associated content pointers / GCS as designed
- [ ] Saving… / Saved visible on metadata patch; split LaTeX updates while typing
- [x] Phone: editor | LaTeX only (split hidden); entry body scrolls in a dedicated pane

## Data and APIs

- Entry metadata: `date`, `order`, `folderId`, `explorerOrder`, `authors`, `phase`, `assetIds`, `isValid`, …
- `GET|PUT …/entries/:id/content`, collab flush internal API
- `GET …/notebooks/:id/events` — SSE metadata fanout
- Client densify: `workspaceState` (not legacy store)

## Non-goals

- TipTap JSON embedded in Firestore documents
- Fully offline notebook creation, metadata changes, comments, and uploads
- Browser Firestore listeners for metadata
