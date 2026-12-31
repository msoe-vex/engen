# Runbook: Compile / PDF failures

## Symptoms

Server compile job stuck or fails; missing TeX packages; export upload 403; blank PDF; `503` compile_service_unavailable.

## Checks

1. Compose/Cloud Run **compile** worker healthy (`:8090/health`); Core `JOB_DISPATCH` matches the deployed path (Compose `http`, production `pubsub` until cutover); Pub/Sub topic/sub lag when using Pub/Sub; due `jobDispatchOutbox` rows and worker `POST /internal/jobs/run` when using HTTP or Tasks
2. Notebook SSE `job.progress` | `job.done` | `job.failed`; Firestore `…/jobs/{jobId}` status
3. Worker logs / `main.log` tail on LuaLaTeX errors (e.g. missing `ulem.sty` → `texlive-plain-generic`)
4. Core export `PUT /internal/compile/export` and GCS `exports/latest.pdf`
5. Worker object pulls (`/internal/storage/object`) failing — empty TipTap/assets → empty/broken PDF

## Mitigations

- Restart `compile` + Core; confirm `INTERNAL_SERVICE_SECRET` matches (Cloud Run: same JSON key inside Secret Manager `engen-app-secrets` / `APP_SECRETS_JSON`; rotate via the GitHub Environment secret then redeploy)
- Retry compile; check `latestExportId` / export URL / version list
- Compile is **server LuaLaTeX only** — there is no in-browser BusyTeX escape hatch
- Related: [FR-compile](../../specs/features/FR-compile.md), [ADR-006](../../architecture/decisions/ADR-006-compile-job.md)
