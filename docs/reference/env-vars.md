# Environment variables

## Website (`website/.env.local`)

See [`website/.env.example`](../../website/.env.example).

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_CORE_API_URL` | Core REST base (orgs, entries, `/ai/complete`, rubrics/judgments) |
| `NEXT_PUBLIC_COLLAB_WS_URL` | Hocuspocus WebSocket |
| `NEXT_PUBLIC_ASSETS_BASE_URL` | Optional Core/public asset base (e.g. org logos on home) |
| `NEXT_PUBLIC_FIREBASE_*` | Firebase web config |
| `NEXT_PUBLIC_USE_FIREBASE_EMULATOR` | `true` → Auth emulator |
| `NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST` | e.g. `localhost:9099` |

## Core / Collab (Compose & Cloud Run)

| Variable | Typical local | Notes |
| --- | --- | --- |
| `AUTH_FALLBACK` | `true` | Plain uid bearer for smoke; **false** in prod |
| `FIRESTORE_EMULATOR_HOST` | set in Compose | Emulator |
| `STORAGE_BACKEND` | `memory` or GCS | Local vs real bucket |
| `GCS_BUCKET` | project bucket | Production |
| `SERVICE_ADMIN_UID` | `service-admin` | Local platform admin |
| `COLLAB_AUTH_DISABLED` | `true` local only | **false** in prod |
| `CORE_API_URL` | Collab → Core | Flush / connections |
| `WORK_DIR` | System temporary directory | Optional parent directory for isolated compile workspaces; each workspace is deleted when the job ends. |
| `LATEX_RUNS` | `2` | Compile worker passes: `1` or `2`. Each pass has a 10-minute deadline. |
| `JOB_CREDENTIAL_PROJECT` | unset | Optional Secret Manager project for short-lived judge job secrets. Local `http`/`tasks` dispatch uses an in-memory store when this is unset. |
| `INVITE_TTL_DAYS` | `14` | Invite expiry default |
| `BODY_LIMIT_BYTES` | `67108864` (64 MiB) | Positive integer maximum for Core request bodies, including streamed/chunked assets and PDF exports. Rubric uploads are additionally limited to 20 MiB. Defaults to `MAX_UPLOAD_BYTES` in shared. |
| `VERTEX_STUB` | `true` local | When `true`, Core `POST /ai/complete` returns 503 (fail closed) |
| `VERTEX_ACCESS_TOKEN` | optional | Vertex bearer; else ADC via `google-auth-library` |
| `VERTEX_LOCATION` / `VERTEX_MODEL` | `us-central1` / `gemini-2.0-flash-001` | Vertex target |
| `GCP_PROJECT_ID` | prod project | Vertex project (falls back to `FIREBASE_PROJECT_ID`) |
| `JOB_DISPATCH` | `pubsub` | `pubsub` \| `http` \| `tasks` \| `none` — Core job wake. Compose sets `http`. Deploys default to `tasks`; the `JOB_DISPATCH` GitHub environment variable overrides that default when set. Cloud Tasks cutover is still unverified ([ADR-008](../architecture/decisions/ADR-008-job-dispatch-evolution.md), [#96](../planning/issues/96-cloud-tasks-http-workers.md)) |
| `COMPILE_WORKER_URL` / `JUDGE_WORKER_URL` / `BACKUP_WORKER_URL` | unset | Worker origins for `http`/`tasks` dispatch. Cloud Tasks worker URLs must be HTTPS origins with path `/`. |
| `CLOUD_TASKS_PROJECT` / `CLOUD_TASKS_LOCATION` / `CLOUD_TASKS_SERVICE_ACCOUNT` | unset | Cloud Tasks project, location, and OIDC service account when `JOB_DISPATCH=tasks` |
| `CLOUD_TASKS_OIDC_AUDIENCE` | worker URL | Audience on Cloud Tasks OIDC tokens. Production uses `engen-cloud-tasks`. |
| `CLOUD_TASKS_QUEUE_COMPILE` / `CLOUD_TASKS_QUEUE_JUDGE` / `CLOUD_TASKS_QUEUE_BACKUP` | type name | Optional queue names |
| `CLOUD_TASKS_DEADLINE_SECONDS` | `600` | Cloud Tasks HTTP deadline |
| `SCHEDULER_SERVICE_ACCOUNT` / `SCHEDULER_OIDC_AUDIENCE` | unset | Cloud Scheduler identity for `POST /internal/jobs/reconcile-dispatch` |
| `GOOGLE_CLOUD_PROJECT` / `GCP_PROJECT_ID` | `demo-engineering-notebook` local | Pub/Sub + Vertex project |
| `PUBSUB_TOPIC_COMPILE` / `PUBSUB_TOPIC_JUDGE` | `notebook-jobs-compile` / `notebook-jobs-judge` | Topic overrides |
| `NOTIFICATION_PROVIDER` | `console` | `console` \| `none` \| `resend` |
| `NOTIFICATION_LOG_BODY` | unset | Set to `1` only for local development to print console email bodies, which may contain verification links or codes. Ignored in production; unsubscribe tokens are always redacted. |
| `RESEND_API_KEY` / `RESEND_FROM` | — | Required when provider=`resend` |
| `PUBLIC_APP_URL` | `http://localhost:3000` | Links in invite / secondary-email verify emails |
| `INTERNAL_SERVICE_SECRET` | compose `local-dev-secret` | **Required** for Core ↔ worker / collab. Fail closed when unset (403) unless local `ALLOW_INSECURE_INTERNAL=1`. Fatal if unset when `NODE_ENV=production`. |
| `ALLOW_INSECURE_INTERNAL` | unset | `1` only for local smoke without a secret — never in prod |
| `CORS_ORIGIN` | unset → allow all in non-prod | Comma-separated browser origins; production without it denies browser CORS |
| `REQUIRE_INTERNAL_SECRET` | — | Legacy alias intent covered by fail-closed + `ALLOW_INSECURE_INTERNAL` |
| `APP_SECRETS_JSON` | unset locally | **Cloud Run only.** Full JSON payload from Secret Manager `engen-app-secrets`, mounted as one env var. Runtime loaders expand keys into discrete env vars (see below). Leave unset for Compose / `.env`. |

### Cloud Run: `APP_SECRETS_JSON`

Cloud Run cannot project JSON fields into separate env vars. Each service mounts Secret Manager `engen-app-secrets` as `APP_SECRETS_JSON` and expands it at process start via `loadAppSecretsFromEnv` (Node, `@engineering-notebook/shared`) or `load_app_secrets_from_env` (Python judge).

JSON keys match the discrete env names apps already use:

| JSON key | Used by |
| --- | --- |
| `BETTER_AUTH_SECRET` | website, core |
| `INTERNAL_SERVICE_SECRET` | website, core, collab, compile, judge |
| `GOOGLE_CLIENT_SECRET` / `GITHUB_CLIENT_SECRET` / `DISCORD_CLIENT_SECRET` / `LINKEDIN_CLIENT_SECRET` | website |
| `RESEND_API_KEY` | core |

Local Compose continues to set those discrete vars directly; without `APP_SECRETS_JSON` the loaders no-op. Explicit non-empty process env always wins over JSON.

Deploy wiring: [external-services-setup.md](../guides/external-services-setup.md).
