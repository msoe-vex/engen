# Local development

API services hot-reload in Docker; the website runs on the host with Next HMR.

## Prerequisites

- **Node.js 20.19 or later in the 20.x line, or 22.12+** (nvm recommended) — website + IDE IntelliSense and Knip
- **Docker** — Firebase, GCS, Core, Collab, Agents

### IDE / IntelliSense

Install host deps once (services are Docker-only at runtime, but `node_modules` are needed for TypeScript in the editor):

```bash
# from repo root — workspaces (shared + core/collab) + website
npm run install:all
```

Then in Cursor/VS Code: use the workspace TypeScript version if prompted (`js/ts.tsdk.path` → root `node_modules/typescript`).

Run `npm run ci` from the repository root for the same type checks, lint, tests, and Knip unused-code check as GitHub Actions. The checks are defined in `scripts/ci/check.sh`. Run `npm run knip` to check unused code on its own. Knip uses the entry points and exclusions in `knip.json`; an unused export can still be used within its own file.

Website tests are checked by CI but excluded from the website Docker build context because collaboration integration tests depend on Core source that is not included in the website image.

### Browser tests on Linux

The offline-recovery browser tests use Playwright to run Chromium. From the repository root, install the Node dependencies first, then install Chromium and its Linux system libraries:

```bash
npm run install:all
cd website
npx playwright install --with-deps chromium
npm run test:browser
```

On supported Debian/Ubuntu systems, `--with-deps` uses the system package manager and may prompt for `sudo`. It needs network access. The browser binaries are stored in Playwright’s user cache (normally `~/.cache/ms-playwright`); no `/tmp` library path or `LD_LIBRARY_PATH` override is needed. On other Linux distributions, install the libraries reported by Playwright using your distribution’s package manager, then run `npx playwright install chromium`. If `sudo` is unavailable, ask a system administrator to install the missing libraries.

`npm run install:all` installs the Playwright JavaScript package but does not install Chromium or Linux libraries. The browser tests bind a local test server and must be allowed to connect to localhost. They are currently opt-in: `npm run ci` and GitHub Actions run the regular website tests but skip `test:browser`.

If `npm install` hits `EACCES` under `services/*/node_modules`, those dirs were created as root by Docker:

```bash
docker run --rm -v "$PWD":/repo -w /repo alpine chown -R "$(id -u):$(id -g)" services/*/node_modules
```

## Start

**Terminal 1 — backends (watch)**

```bash
cd infra
docker compose -f docker-compose.yml up --build firebase gcs core collab compile judge mailpit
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
| Pub/Sub emulator | localhost:8085 |
| Mailpit (local email UI) | http://localhost:8025 (SMTP on `mailpit:1025` for Core) |

### Async jobs (Pub/Sub)

Compose runs **`pubsub`** emulator, **`pubsub-init`** (topics/subs), and **`compile`** / **`judge`** pull workers. Core publishes via `JobDispatchPort` (`JOB_DISPATCH=pubsub`). Same topic names as GCP — [async-jobs.md](../02-architecture/async-jobs.md), [ADR-008](../02-architecture/decisions/ADR-008-job-dispatch-evolution.md).

```bash
cd infra && docker compose -f docker-compose.yml up --build firebase gcs pubsub core collab compile judge website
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

With the full stack up (`firebase gcs pubsub core collab compile judge website`):

1. **Pub/Sub jobs** — Compile a notebook; Core publishes; compile worker pull completes; SSE shows progress. Repeat for Judge normalize/score.
2. **Password reset** — Forgot password on auth chrome; check Auth emulator for the reset link.
3. **Public org** — Set org slug + visibility public in **Org Settings**; open `/o/<slug>`; edit donors/projects/events tabs + Settings chrome (legacy `/orgs/<id>/public` redirects to Settings).
4. **Notebook share link** — Compile a PDF; on Compile → **Links**, create a share link bound to a version; copy `/o/<slug>/n/<key>`; opening the link should show the PDF (website → Core proxy, not a raw GCS URL).
5. **Alumni** — Mark a member alumni; confirm they **still** have the same role-based access (label only — #61).
6. **Member photo** — People → upload photo; avatar shows; public Members card uses `imageAssetId` when curated.
7. **Secondary email** — Account → add secondary; with `NOTIFICATION_LOG_BODY=1` in local development, verify via the console-logged link (`#token=`); invite matching accepts verified secondary. Treat the printed link as a credential. Links expire after 24 hours; use Send new link on the pending address to replace one.
