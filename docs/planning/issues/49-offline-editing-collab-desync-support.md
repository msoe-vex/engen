# #49 — Offline editing & collab desync support

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/49
- **Status:** Open
- **Priority:** P4

## Goal and current behavior

Let someone continue editing an already opened entry body when Collab disconnects, keep those edits across a browser refresh or close, and merge them when the connection returns. Today the editor waits for its first Hocuspocus sync; unsent Yjs changes can survive a disconnect in an open tab but can be lost on refresh or close. Entry metadata, comments, and assets use separate online services; this issue does not make the whole application offline-first.

## Plan

1. Reproduce the current behavior for a disconnect, Collab restart, refresh, and concurrent edits; identify when the provider reports sync and when the editor mounts and mirrors TipTap JSON.
2. Persist Yjs updates in browser storage for each authenticated user and document (evaluate a maintained Yjs IndexedDB provider). Hydrate the existing Y.Doc before enabling a cached editor; never initialize a new empty document as if it were a previously synced entry. First-time entry access still requires a successful server sync. Handle unavailable storage, quota failures, logout/account changes, and shared-device privacy explicitly; do not silently discard pending edits.
3. Keep the editor usable after a previously successful sync while disconnected. On reconnect, merge Yjs updates through the existing authenticated provider and ensure the TipTap JSON mirror and server persistence converge on the merged document. Do not claim server durability merely because a WebSocket reconnects; verify the actual acknowledgement and flush semantics, and describe any limitation honestly.
4. Show clear connection and local-save/sync state, including actionable errors when local persistence or authentication fails. Preserve pending edits when access is revoked or a session expires; do not upload them under a different account. Retain existing archived-notebook restrictions and make online-only metadata, comments, and uploads clear where relevant.
5. Add targeted tests for hydration, reconnect and concurrent edits, storage/auth failures, account isolation, and first-load safety; run affected website and collaboration checks. Manually verify a real browser offline/refresh/reconnect flow and server restart, including the content mirror used by compile.
6. Update `docs/specs/features/FR-entries-collab.md`, `docs/architecture/realtime.md`, and any affected data/privacy or operational documentation to match the implemented guarantees and limitations.

## Acceptance criteria

- [ ] After a successful online open, body edits made while disconnected survive refresh and browser restart on the same browser profile and account, subject to browser storage availability.
- [ ] Reconnection merges offline and concurrent remote edits without silently overwriting either; the resulting body and compile-facing content eventually agree.
- [ ] A never-synced entry does not open as an empty editable document while offline; a storage failure is visible and does not falsely promise durability.
- [ ] Connection, locally saved, pending, and confirmed states are represented accurately; failed authentication or revoked access leaves pending local work intact and visible.
- [ ] Cached content is isolated by account and document, with explicit cleanup/privacy behavior; an account switch cannot expose or send another user's pending changes.
- [ ] Tests cover the above, including archived notebooks and relevant existing online behavior.

## Scope and implementation notes

- The initial scope is entry **bodies** previously opened online, not offline notebook discovery, metadata edits, comments, image uploads, or first-time access. Browser eviction, private browsing, and clearing site data may remove local data; surface the limitation.
- Expected touchpoints: `website/src/components/notebook/CollaborativeEntryEditor.tsx`, editor connection UI, a small local persistence integration and tests; inspect Collab/Core flush and mirror paths before deciding whether server changes or an API contract are needed. A new dependency or schema/API change is not assumed.
- Local recovery data is unencrypted for the first release; explain browser-profile access and shared-device risks.
- On explicit sign-out, clear synced cache; if edits are pending, ask whether to keep them on this device or discard them. On unexpected session expiry, retain pending edits. Require a recovery export when access is revoked; never sync pending data as a different account.
- A full offline refresh currently fails before the editor mounts because notebook metadata and session state are fetched online. Plan account-scoped recovery and metadata hydration as well as editor persistence; do not claim offline reload until the full route is verified.
- Distinguish local transaction completion, collaboration acknowledgement, and durable server flush. The existing collaboration sync event is not a durable-flush acknowledgement; establish and test the latter before clearing pending data or reporting it saved to the server.
