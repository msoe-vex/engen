# Compile worker

On-demand LuaLaTeX worker for notebook PDFs (`job type: compile`). Talks to Core over internal APIs; the website never calls this service directly.

The worker's `template/` directory owns the PDF's `main.tex`, `notebook.sty`, and fonts. The worker copies these files into each compile workspace; an optional `TEMPLATE_DIR` environment variable overrides the bundled template.

The image installs Noto Color Emoji for missing-glyph fallback. The compiler disables shell escape and the Lua socket library. GitHub CI does not build this image or run LuaLaTeX. From the repository root, build the image and run the PDF smoke test by mounting the test directory:

```sh
docker build -f services/compile/Dockerfile -t engen-compile-smoke .
docker run --rm --mount "type=bind,source=$PWD/services/compile/tests,target=/app/tests,readonly" --entrypoint npm engen-compile-smoke run test:pdf
```

The offline backup rebuild uses the same image:

```sh
RUN_BACKUP_PDF_SMOKE=1 npm --prefix services/core test -- tests/backup-writer.test.ts
```

See [ADR-006](../../docs/02-architecture/decisions/ADR-006-compile-job.md) and [ADR-008](../../docs/02-architecture/decisions/ADR-008-job-dispatch-evolution.md).

## Modes

| `COMPILE_MODE` | Behavior |
| --- | --- |
| `server` (default) | HTTP health on `:8090`, `POST /internal/jobs/run` for HTTP/Tasks delivery, and production `/pubsub` until cutover |
| `job` | One-shot CLI — Cloud Run Job / `docker compose run` |

## Local (wired to UI)

```bash
cd infra
docker compose -f docker-compose.yml up --build firebase gcs core collab compile judge backup website
```

Core uses `JOB_DISPATCH=http`. On **Compile** in the app:

1. Browser `POST /orgs/…/notebooks/…/compile` → durable job → `202 { jobId }` (or `409` if in flight)
2. Core `JobDispatchPort` POSTs `{ version, jobId, orgId, notebookId, type }` to `POST /internal/jobs/run`
3. Worker claims a lease → fetches **metadata** snapshot → TipTap + assets via `/internal/storage/object` → LuaLaTeX → `PUT /internal/compile/export`
4. SSE `job.progress` / `job.done` / `job.failed`
5. UI refreshes the PDF

Compile is **server LuaLaTeX only** — there is no in-browser BusyTeX fallback.

## Prod (Cloud Run)

Private service that scales to zero. See [async jobs](../../docs/architecture/async-jobs.md).

## One-shot

```bash
docker compose -f docker-compose.yml run --rm \
  -e COMPILE_MODE=job \
  -e ORG_ID=… -e NOTEBOOK_ID=… \
  compile
```
