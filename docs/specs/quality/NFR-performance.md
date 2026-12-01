# NFR-performance: Performance

Status: partial  

## Requirement

- Explorer filters and schedule operate on already-loaded notebook metadata without blocking the editor (client-side).
- BusyTeX compile runs in-browser; UI should show progress steps.
- Asset reads use signed URLs / cache; avoid re-downloading when `assetCache` hit.

## Current implementation

Client filters; BusyTeX status callbacks; `workspaceState.assetCache` for session previews.

## Verification

- Manual: open notebook with 100+ entries — filter remains interactive
- Compile progress UI updates through steps

## Gaps

- Server search / pagination for very large notebooks — [backlog](../backlog.md)

## Latency Targets (p95)

- **Health & lightweight API reads (`GET /health`, `GET /org`):** `p95 < 200ms`
- **Standard Firestore-backed CRUD:** `p95 < 500ms`
- **WebSocket handshake (`wss://collab`):** `p95 < 300ms`
- **Cold start (scale-from-zero):** `p95 < 2,000ms`
- **Async workers (`compile` / `judge`):** `p95 < 30s`

Verified via `k6` load testing ([load-testing.md](../../guides/load-testing.md); generate a local report with `python3 scripts/load/run-load-report.py`).
