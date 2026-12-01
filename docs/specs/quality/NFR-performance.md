# NFR-performance: Performance

Status: partial  

## Requirement

- Explorer filters and schedule operate on already-loaded notebook metadata without blocking the editor (client-side).
- Server compile jobs report progress via SSE; UI shows percent + current status.
- Asset reads use signed URLs / cache; avoid re-downloading when `assetCache` hit.

## Current implementation

Client filters ([ADR-012](../../architecture/decisions/ADR-012-metadata-only-entry-filter.md)); Compose/Cloud Run `compile` job progress; `workspaceState.assetCache` for session previews.

## Verification

- Manual: open notebook with 100+ entries — filter remains interactive
- Compile progress UI updates through SSE job events

## Gaps

- Pagination for very large notebooks — [backlog](../../planning/backlog.md)

## Latency Targets (p95)

- **Health & lightweight API reads (`GET /health`, `GET /org`):** `p95 < 200ms`
- **Standard Firestore-backed CRUD:** `p95 < 500ms`
- **WebSocket handshake (`wss://collab`):** `p95 < 300ms`
- **Cold start (scale-from-zero):** `p95 < 2,000ms`
- **Async workers (`compile` / `judge`):** `p95 < 30s`

Verified via `k6` load testing ([load-testing.md](../../guides/load-testing.md); generate a local report with `python3 scripts/load/run-load-report.py`).
