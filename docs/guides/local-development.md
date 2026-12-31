# Local development

API services hot-reload in Docker; the website runs on the host with Next HMR.

## Prerequisites

- **Node.js 20.19 or later in the 20.x line, or 22.12+** (nvm recommended) — website + IDE IntelliSense and Knip
- **Docker** — Firebase, GCS, Core, Collab, Agents
- **[uv](https://docs.astral.sh/uv/)** — installs Python 3.12 and the judge test packages for `npm run ci`. GitHub CI and the judge image use 3.12. Compose `judge` does not need a host Python install.

### IDE / IntelliSense

Install host deps once (services are Docker-only at runtime, but `node_modules` are needed for TypeScript in the editor):

```bash
# from repo root — workspaces (shared + core/collab) + website
npm run install:all
```

Then in Cursor/VS Code: use the workspace TypeScript version if prompted (`js/ts.tsdk.path` → root `node_modules/typescript`).

Run `npm run ci` from the repository root for the same type checks, lint, tests, and Knip unused-code check as GitHub Actions. The checks are defined in `scripts/ci/check.sh`. Core tests set `JOB_DISPATCH=none` so route tests do not call Pub/Sub or need Google credentials. Run `npm run knip` to check unused code on its own. Knip uses the entry points and exclusions in `knip.json`; an unused export can still be used within its own file.

Judge tests import the worker, including `httpx` and LangGraph. Install those packages with `uv` into a repository-root `.venv` on Python 3.12. `.python-version` pins 3.12. `.venv/` is gitignored.

```bash
uv python install 3.12
uv venv --python 3.12 .venv
uv pip install -r services/judge/requirements.txt
npm run ci
```

`scripts/ci/check.sh` runs judge tests with `.venv/bin/python3` when that file exists, so the virtualenv does not need to be activated. GitHub Actions does not use `uv`: the `verify` job sets up Python 3.12, runs `python3 -m pip install -r services/judge/requirements.txt`, then `npm run ci`. Pull request CI does not build the compile image or run LuaLaTeX. The PDF smoke and offline backup rebuild stay manual; see [`services/compile/README.md`](../../services/compile/README.md).

Website tests are checked by CI but excluded from the website Docker build context because collaboration integration tests depend on Core source that is not included in the website image.

If `npm install` hits `EACCES` under `services/*/node_modules`, those dirs were created as root by Docker:

```bash
docker run --rm -v "$PWD":/repo -w /repo alpine chown -R "$(id -u):$(id -g)" services/*/node_modules
```

## Start

**Terminal 1 — backends (watch)**

```bash
cd infra
docker compose -f docker-compose.yml up --build firebase gcs core collab compile judge backup mailpit
```

First boot can take a few minutes (Firebase image build installs JDK + firebase-tools once; **compile** pulls TeX Live once). Leave this running. If the firebase container exits with `ENOTEMPTY` / `Permission denied` on `/usr/local/bin/firebase`, rebuild that service: `docker compose build --no-cache firebase && docker compose up -d firebase`.

**Terminal 2 — website**

```bash
cd website
npm install
npm run dev
```

Open **http://localhost:3000**.

Sign in with **Continue with dev token** → `service-admin`, or create an email/password user (Auth emulator).

Create an organization → notebook → **New entry** (opens `/orgs/…/notebooks/…/entries/…`).

### Server compile (Compose `compile`)

Include `compile` in the backend `up` (above) — required for Compile page parity with prod. Flow: `POST …/compile` → durable job + `JobDispatchPort` → worker (`:8090`) → SSE `job.*`.

One-shot still works: `COMPILE_MODE=job docker compose run --rm -e ORG_ID=… -e NOTEBOOK_ID=… compile`.

There is **no** in-browser BusyTeX fallback — Compose `compile` is required for the Compile page.

### Judge (Compose `judge`)

Include `judge` in the backend `up` (Python LangGraph image — [ADR-007](../02-architecture/decisions/ADR-007-python-langgraph-judge.md)). Open **Judge** in the notebook nav; use **BYOK** (Settings keys) or **Vertex** (platform grant). No local/Ollama path.

See [`services/judge/README.md`](../../services/judge/README.md).

See [`services/compile/README.md`](../../services/compile/README.md) and [ADR-006](../02-architecture/decisions/ADR-006-compile-job.md).

| Route | Screen |
| --- | --- |
| `/` | Organizations home |
| `/orgs/[orgId]` | Organization notebooks |
| `/orgs/[orgId]/members` | Organization members (ACL) |
| `/orgs/[orgId]/invites` | Organization invites |
| `/orgs/[orgId]/notebooks/[notebookId]` | Workspace (redirects to first entry) |
| `/orgs/[orgId]/notebooks/[notebookId]/entries/[entryId]` | Entry editor |
| `/orgs/[orgId]/notebooks/[notebookId]/team/[tab]` | Notebook team (identity / roster / phases) |
| `/orgs/[orgId]/notebooks/[notebookId]/calendar` | Calendar |
| `/account` | User account (theme, GenAI BYOK, default authors) |
| `/admin` | Service Administrator |

If port 3000 is busy, stop the Compose website container (`docker compose stop website`) or use the port Next prints (e.g. 3001).

### Website env

Copy once (or rely on code defaults in development):

```bash
cd website
cp .env.example .env.local
```

`NEXT_PUBLIC_USE_FIREBASE_EMULATOR=true` points Auth at **localhost:9099**. Without it, email sign-in hits production Firebase and fails with `auth/api-key-not-valid`.

## Endpoints

| Service | URL |
| --- | --- |
| Website | http://localhost:3000 |
| Core API | http://localhost:8080 |
| Collab WebSocket | ws://localhost:1234 |
| Firebase Emulator UI | http://localhost:4000 |
| Auth emulator | localhost:9099 |
| Firestore emulator | localhost:8081 |
| fake-gcs | http://localhost:4443 (host). Core uses `GCS_EMULATOR_ENDPOINT=http://gcs:4443` plus compose `-public-host`/`-external-url` for that Docker DNS name. Do not set `STORAGE_EMULATOR_HOST` — the Node client then omits `/storage/v1` on reads. |
| Compile worker (health) | http://localhost:8090 |
| Judge worker (health) | http://localhost:8091 |
| Backup worker (health) | http://localhost:8092 |
| Mailpit (local email UI) | http://localhost:8025 (SMTP on `mailpit:1025` for Core) |

### Async jobs (HTTP)

Compose runs **`compile`**, **`judge`**, and **`backup`** HTTP workers. Core uses `JOB_DISPATCH=http` and POSTs `{ version, jobId, orgId, notebookId, type }` to `POST /internal/jobs/run`. That path is not a durable queue. Core records an outbox row and retries while the job is queued or its lease has expired. Production still uses Pub/Sub until Cloud Tasks cutover — [async-jobs.md](../architecture/async-jobs.md), [ADR-008](../architecture/decisions/ADR-008-job-dispatch-evolution.md).

```bash
cd infra && docker compose -f docker-compose.yml up --build firebase gcs core collab compile judge backup website
```

Image builds use the **repo root** as Docker context. Root [`.dockerignore`](../../.dockerignore) excludes host `node_modules` / `.next` so `COPY website/ ./` cannot replace the image’s `@engineering-notebook/shared` directory with the local `file:` symlink (#57).

Rebuild website only:

```bash
docker build -f website/Dockerfile -t engen-website .
# or from infra/
docker compose -f docker-compose.yml build website
```

## Firebase emulator

With the stack up, open **http://localhost:4000**.

| Tab | Use |
| --- | --- |
| **Authentication** | Users created via email sign-up on the site (or the UI) |
| **Firestore** | Orgs, members, notebooks, entries, users, invites |

Auth/Firestore talk to the emulators automatically (`FIRESTORE_EMULATOR_HOST` / Auth emulator host in Compose; website uses `NEXT_PUBLIC_USE_FIREBASE_EMULATOR`).

Project id: `demo-engineering-notebook`.

Compose volumes persist object blobs (`gcs_data`). Auth/Firestore emulator data imports from and exports to `infra/emulator-data/` on the host (git-ignored, running with host UID/GID so files remain owned by your user). Core writes Yjs/assets to fake-gcs (not in-process memory). `docker compose down -v` wipes Docker volume data.

## Reloading

| Edit | Result |
| --- | --- |
| `services/core\|collab/src/**` | Container restarts (`tsx watch`) |
| `website/**` | Next HMR |
| `packages/shared/**` | Rebuild shared, then rebuild API images |

```bash
cd packages/shared && npm run build
cd ../infra && docker compose -f docker-compose.yml up -d --build core collab
```

## Auth notes

- Compose sets `AUTH_FALLBACK=true`: bearer can be a plain uid (`service-admin`) or Firebase ID token.
- `service-admin` is the local Service Administrator (`SERVICE_ADMIN_UID`).
- Password reset uses Firebase Auth emulator (`sendPasswordResetEmail`). Social / link providers need Firebase console config (limited on emulator).
- `NOTIFICATION_PROVIDER=console` logs notification metadata without message bodies. For local testing only, `NOTIFICATION_LOG_BODY=1` prints bodies, which can expose verification links and codes; unsubscribe tokens remain redacted. Set `resend` + `RESEND_API_KEY` for production.
- Compose sets `INTERNAL_SERVICE_SECRET=local-dev-secret` on Core, Collab, compile, and judge. Without it, internal routes return 403 unless you explicitly set `ALLOW_INSECURE_INTERNAL=1` (local only).

See [api-contracts.md](../03-reference/api-contracts.md) for routes.

## Compose smoke checklist

With the full stack up (`firebase gcs core collab compile judge backup website`):

1. **HTTP jobs** — Compile a notebook; Core POSTs the worker envelope; the compile worker claims a lease and SSE shows progress. Repeat for Judge normalize/score and backup export.
2. **Password reset** — Forgot password on auth chrome; check Auth emulator for the reset link.
3. **Public org** — Set org slug + visibility public in **Org Settings**; open `/o/<slug>`; edit donors/projects/events tabs + Settings chrome (legacy `/orgs/<id>/public` redirects to Settings).
4. **Notebook share link** — Compile a PDF; on Compile → **Links**, create a share link bound to a version; copy `/o/<slug>/n/<key>`; opening the link should show the PDF (website → Core proxy, not a raw GCS URL).
5. **Alumni** — Mark a member alumni; confirm they **still** have the same role-based access (label only — #61).
6. **Member photo** — People → upload photo; avatar shows; public Members card uses `imageAssetId` when curated.
7. **Secondary email** — Account → add secondary; with `NOTIFICATION_LOG_BODY=1` in local development, verify via the console-logged link (`#token=`); invite matching accepts verified secondary. Treat the printed link as a credential. Links expire after 24 hours; use Send new link on the pending address to replace one.
