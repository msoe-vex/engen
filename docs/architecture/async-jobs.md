# Async jobs (Core jobs + workers)

**Status:** Compose uses `JOB_DISPATCH=http` and worker `POST /internal/jobs/run`. Deploys use Cloud Tasks. HTTP receivers exist on compile, judge, and backup.
**ADRs:** [ADR-006](./decisions/ADR-006-compile-job.md), [ADR-007](./decisions/ADR-007-python-langgraph-judge.md), [ADR-013](./decisions/ADR-013-cloud-tasks-http-workers.md).  
**Sequences:** [diagrams.md](./diagrams.md).

## Goal

Long work must not run inside a Core request timeout. Pattern:

1. UI → Core `POST …/jobs` (or `POST …/compile`)  
2. Core writes durable job doc + optional lock  
3. `JobDispatchPort` wakes the worker: local HTTP or Cloud Tasks on deploy  
4. The worker claims a Core lease and reports via Core internal APIs + SSE

```mermaid
flowchart LR
  UI["website"]
  Core["Core jobs + SSE"]
  Disp["JobDispatchPort"]
  CW["compile worker"]
  JW["judge worker"]
  BW["backup worker"]
  Store["Firestore + GCS"]

  UI -->|enqueue| Core
  Core --> Disp
  Disp -->|"Compose HTTP or Cloud Tasks"| CW
  Disp -->|"Compose HTTP or Cloud Tasks"| JW
  Disp -->|"HTTP/Tasks"| BW
  CW --> Core
  JW --> Core
  BW --> Core
  Core --> Store
```

Compose: Core `JOB_DISPATCH=http` with `COMPILE_WORKER_URL`, `JUDGE_WORKER_URL`, and `BACKUP_WORKER_URL`. Workers accept `x-internal-secret` locally. Production Cloud Tasks send a Google OIDC token for `CLOUD_TASKS_SERVICE_ACCOUNT` and audience `CLOUD_TASKS_OIDC_AUDIENCE`.

`JOB_DISPATCH=none` disables wake (tests). `JOB_DISPATCH=http` POSTs the transport-neutral envelope to the worker URLs. `JOB_DISPATCH=tasks` creates Cloud Tasks for the same envelope. Unset Core `JOB_DISPATCH` defaults to `tasks`. Deploys set `tasks`.

## Blob IO (workers → Core only)

Compile and judge **never** talk to the object store SDK. Bytes flow through Core internal APIs; Core uses `StoragePort` (GCS adapter).

| Direction | API |
| --- | --- |
| TipTap / assets / rubric source **read** | `GET /internal/storage/object?orgId&notebookId&key=` (key from snapshot / `gcsKeys`) |
| Compile snapshot (paths only) | `GET /internal/compile/snapshot` |
| Asset path resolve | `GET /internal/compile/asset-ref` |
| Export PDF **write** | `PUT /internal/compile/export` |
| Judge rubric meta / progress / complete | `/internal/judge/*` |

**Allowed keys** for `/internal/storage/object`: under `organizations/{orgId}/notebooks/{notebookId}/` **or** org assets `organizations/{orgId}/assets/`. Object-key layout: [schema.md](../03-reference/schema.md#object-key-contract-adapter-agnostic).

Website and Collab never open the blob store — Collab loads/flushes Yjs via Core `/internal/collab/*`.

## Progress SSE

Workers call Core progress endpoints; Core fans out `job.progress` with `status` (human message), `progress` (0–100), and optional **`stage`** / **`detail`** (compile uses `prepare` | `build` | `save`). Website Compile UI shows stage + a short rolling log; durable loading toasts are notebook-scoped ([public-collab plan Epic B](../01-requirements/plans/public-collab-comments-polish.md)).

The first progress update moves a queued job and its lock to `running`; there is no separate worker-start transition.

Core reserves a job and its single-flight lock in one transaction. Progress and terminal status updates also check lock ownership transactionally, so a late update cannot replace or delete a newer job's lock, and terminal job status is not overwritten.

Outbox jobs are marked `leaseRequired`. Unleased callbacks cannot complete, fail, or publish those jobs. Compile PDFs are written to `job-artifacts/compile/{orgId}/{notebookId}/{jobId}.pdf` first. Core rechecks the requester's notebook access, the current lease, and lock ownership, then promotes the file to `export/latest.pdf` and completes the job. A failed, cancelled, stale, or unauthorized write deletes the staging object and leaves the previous preview in place. User-facing signed URLs are issued only for published export keys, never for staging objects. Because `latest.pdf` is reused, an already-issued preview URL stays valid until it expires and may observe the bytes from a later successful promotion. Saved-version URLs remain bound to immutable version keys.

Judge BYOK credentials never appear in the job record or the delivery envelope; the job keeps only an expiry time. Core stores each credential in an expiring Secret Manager secret named `judge-job-{jobId}`, and IAM limits Core's read, write, and delete access to that prefix. The worker fetches it through `POST /internal/jobs/credentials` while holding the lease. Core tries to delete it after a terminal outcome, with expiry as the backstop. An expired or missing credential fails the job and asks the user to resubmit.

Judge keeps model settings and user-provided credentials in task-local context, so concurrent asynchronous jobs cannot overwrite one another's inference settings. The context is cleared when a job finishes.

Each worker stops after 540 seconds of work and records a terminal failure, leaving a minute of the 600-second Cloud Run and Cloud Tasks limit. On backup, final publication is not interrupted.

Backup is the only path for ZIP import and export. Import takes two `backup.import` jobs: a `preview` job per user, then an `apply` job that holds the notebook lock. The browser uploads the archive to a signed URL, and the worker moves archives and PDFs through signed URLs from `/internal/backup/transfer`, so they avoid Cloud Run's 32 MiB limit. Local storage sends them through Core instead. Archives live under `backup-jobs/` and expire after two days. Export is allowed on archived notebooks. The website polls job progress for up to 11 minutes. See the [backup archive format](../reference/backup-archive.md).

HTTP receivers claim a lease, renew it while working, and return success only after Core stores a terminal outcome. Duplicate delivery of a finished job returns success without repeating work. A busy lease returns 409 so the caller can retry.

HTTP and Tasks dispatch keep a `jobDispatchOutbox` row until the job is terminal. Core retries that row while the job is queued or its lease has expired, including after a worker releases a lease. A live lease delays the next check and does not count toward the 20-attempt limit. After 20 unsuccessful deliveries of a still-queued job, Core fails the job with a retry message. Local `JOB_DISPATCH=http` remains fire-and-forget; the outbox is what recovers a down worker, a Core restart, or an expired lease. Rollback is a revert of the Cloud Tasks deploy; see the [job dispatch cutover runbook](../ops/runbooks/job-dispatch-cutover.md).

## Related

- Env: [env-vars.md](../03-reference/env-vars.md)  
- Local: [local-development.md](../04-guides/local-development.md)  
- Ports: [ADR-009](./decisions/ADR-009-platform-ports.md), [platform-ports Epic B](../01-requirements/plans/platform-ports.md)  
- Issue [#93](https://github.com/msoe-vex/engen/issues/93)
