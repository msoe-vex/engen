# Engineering Notebook Editor (ENGen)

Cloud-native collaborative engineering notebook built with a microservices architecture on **Google Cloud Run**: **Next.js + Better Auth** (`website`), **Fastify REST/SSE API** (`core`), **Hocuspocus/Yjs WebSocket** (`collab`), **LuaLaTeX PDF worker** (`compile`), **AI Rubric Judge worker** (`judge`), and **backup worker** (`backup`), backed by **Firestore**, **Cloud Storage**, and **Resend**. Production job wake still uses Cloud Pub/Sub until Cloud Tasks cutover.

Live deployment: **https://engen.msoevex.com** · **[Final Project Report](docs/report.md)**

![ENGen Cloud Architecture Overview](docs/architecture/diagrams/cloud.png)

---

## Documentation map

Full index: **[docs/README.md](docs/README.md)** · Agent & contributing guide: **[AGENTS.md](AGENTS.md)**

| Doc | Purpose |
| --- | --- |
| **[docs/architecture/diagrams/diagrams.md](docs/architecture/diagrams/diagrams.md)** | System architecture & flow diagrams (Cloud + Legacy) |
| **[docs/guides/local-development.md](docs/guides/local-development.md)** | Local stack: Docker APIs + host website |
| **[docs/guides/external-services-setup.md](docs/guides/external-services-setup.md)** | OAuth, Resend, AI providers, and GCP setup |
| **[docs/reference/api-contracts.md](docs/reference/api-contracts.md)** | REST & WebSocket API routes |
| **[docs/reference/schema.md](docs/reference/schema.md)** | Firestore & GCS data model |
| **[infra/terraform/](infra/terraform/)** | Terraform infrastructure & Cloud Run provisioning |

---

## Repository layout

```text
website/           # Next.js SSR + Better Auth UI
services/core/     # Fastify API, RBAC, usage stats, /internal/*
services/collab/   # Hocuspocus / Yjs realtime collaboration (WSS)
services/compile/  # LuaLaTeX PDF worker
services/judge/    # AI rubric judge worker
services/backup/   # Notebook backup export/import worker
packages/shared/   # Shared types, schemas, and LaTeX generators
infra/             # Docker Compose + Terraform Cloud Run config
scripts/           # ci/ deploy helpers; load/ k6 tests & report generator
docs/              # Architecture, requirements, reference, guides
```

---

## Installation & local development

Full steps: **[docs/guides/local-development.md](docs/guides/local-development.md)**.

Terminal 1 — start emulators & backend services

```bash
cd infra
docker compose -f docker-compose.yml up --build core collab compile judge mailpit
```

Terminal 2 — start Next.js website

```bash
cd website
npm install && npm run dev
```

Open **http://localhost:3000**.

---

## API documentation & simple use cases

Full route reference: **[docs/reference/api-contracts.md](docs/reference/api-contracts.md)**.

- **Health check:**
  ```bash
  curl https://api.engen.msoevex.com/health
  ```
- **List your organizations (authenticated):**
  ```bash
  curl -H "Authorization: Bearer <token>" https://api.engen.msoevex.com/org
  ```
- **Create an organization:**
  ```bash
  curl -X POST -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
    -d '{"name":"MSOE VEX"}' https://api.engen.msoevex.com/org
  ```
- **Endpoint usage statistics (admin-only):**
  Available in-app at `/admin` and via the administrative endpoint in `services/core`.

---

## Load testing & performance report

Run the `k6` load test (ramping up to 100 VUs across REST + WebSockets) and generate `scripts/load/load-report.md` (gitignored):

```bash
python3 scripts/load/run-load-report.py
```
2. Dev token `service-admin` (or email via Auth emulator)
3. Create org → notebook → entry
4. Firebase Emulator UI: **http://localhost:4000**

| Port | Service |
| --- | --- |
| 3000 | Website (host) |
| 8080 | Core |
| 1234 | Collab WSS |
| 4000 | Firebase Emulator UI |
| 4443 | fake-gcs |
| 8025 | Mailpit (local email UI) |

### Website unit checks

```bash
cd website
npm install
npm run lint && npm test && npm run build
```

---

## Product model

| Concern | Choice |
| --- | --- |
| Auth | Firebase (emulator or prod); local **dev token** = bearer uid |
| Metadata | Firestore `organizations/{orgId}/notebooks/...` |
| Bodies / assets | GCS |
| Live edits | Hocuspocus room `org:{orgId}:notebook:{notebookId}:entry:{entryId}` |
| Backup | ZIP v5 export/import (LWW) |
| Not in scope | GitHub/S3/local FS as live sync |

---

## Environment variables

Compose sets these for containers. For a local `website` against Compose APIs, use `website/.env.local`:

```bash
NEXT_PUBLIC_CORE_API_URL=http://localhost:8080
NEXT_PUBLIC_COLLAB_WS_URL=ws://localhost:1234
NEXT_PUBLIC_ASSETS_BASE_URL=http://localhost:8080
NEXT_PUBLIC_FIREBASE_API_KEY=AIzaSyDocOrLocalEmulatorKey00000000000
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-engineering-notebook.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-engineering-notebook
NEXT_PUBLIC_USE_FIREBASE_EMULATOR=true
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=localhost:9099
```

Or `cp website/.env.example website/.env.local`.

Backend highlights: `AUTH_FALLBACK=true`, `FIRESTORE_EMULATOR_HOST`, `STORAGE_BACKEND=memory`, `SERVICE_ADMIN_UID=service-admin`, `COLLAB_AUTH_DISABLED=true` (local smoke only). See [local-development.md](docs/04-guides/local-development.md).

---

## Cloud Run

Deployments to GCP Cloud Run are fully automated on git push via **GitHub Actions** (`.github/workflows/deploy.yml`) and **Terraform** (`infra/terraform/`), deploying `website`, `core`, `collab`, `compile`, and `judge` with scale-to-zero (`min-instances: 0`).

See the setup guide: [docs/04-guides/external-services-setup.md](docs/04-guides/external-services-setup.md).

---

## CI

[`.github/workflows/verify.yml`](.github/workflows/verify.yml) — shared build, website lint/test/build, service typechecks.

```bash
git config core.hooksPath .githooks   # optional
```
