# ENGen: Microservices Final Project Report

**Live Application:** https://engen.msoevex.com  
**Repository:** https://github.com/msoe-vex/engen

---

## 1. Proposal & Application Overview

**ENGen (Engineering Notebook Generator)** is a cloud-native, collaborative engineering notebook platform built for robotics teams (such as MSOE VEX Robotics). Teams can author rich-text engineering entries in real time, organize them by design-process phases and dates, compile publication-ready LaTeX/PDF notebooks, and evaluate their work against competition rubrics using AI-assisted judging.

---

## 2. Cloud Architecture

![ENGen Cloud Architecture Overview](./architecture/diagrams/cloud.drawio.png)

---

## 3. Minimum Requirements Coverage

### Microservices & Communication (REST / SSE / WebSockets)
ENGen is split into five containerized services:
- **`website` (Next.js + Better Auth):** Server-rendered web UI, OAuth 2.0 / Passkey / 2FA authentication, and client-side TipTap + Yjs editor.
- **`core` (Fastify REST + SSE API):** Central API for organizations, notebooks, entries, invites, RBAC, asset signed URLs, realtime SSE events, and `/internal/*` service endpoints.
- **`collab` (Hocuspocus / Yjs WebSocket):** Real-time collaborative document synchronization over `wss://collab.engen.msoevex.com`.
- **`compile` (Pub/Sub Worker):** Asynchronous XeLaTeX/TeX Live worker that compiles notebooks into PDFs.
- **`judge` (Pub/Sub Worker):** Asynchronous AI rubric evaluation worker.

### Containerized Cloud Deployment
All five services are containerized with Docker, stored in **Google Artifact Registry**, and deployed to **Google Cloud Run** (`us-central1`) using **Terraform** (`infra/terraform/`) and **GitHub Actions** (`.github/workflows/deploy.yml`).

### Access Controls
- **User & Session Auth:** Better Auth (OAuth 2.0, email/password, TOTP/email 2FA, WebAuthn passkeys).
- **Org & Notebook RBAC:** `owner`, `admin`, and `member` roles enforced on every `core` endpoint (`requireOrgMember`, `requireNotebookAccess`), plus `service_admin` for platform administration.
- **Internal Service Auth:** `/internal/*` endpoints (`POST /internal/store`, `POST /internal/notify`, `/internal/compile/*`, `/internal/judge/*`) require `x-internal-secret` (`INTERNAL_SERVICE_SECRET`).

### Endpoint Usage Statistics
- `core` records per-endpoint request counts and latency for each instance, along with aggregate status codes, active WebSocket connections, and accumulated latency, exposed via **`GET /admin/metrics`** (restricted to `service_admin`) and visualized in the `/admin` dashboard.

---

## 4. Additional Requirements & Extra Credit

- **Cloud Storage Systems:** **Google Cloud Firestore** (orgs, notebooks, entries, users, jobs) and **Google Cloud Storage** (images, compiled PDFs, Yjs snapshots via V4 signed URLs).
- **Machine Learning / AI Services:** **`judge`** worker and GenAI caption/summary features integrating **Vertex AI**, **Google Gemini**, **OpenAI**, and **Anthropic**.
- **Testing & Monitoring Frameworks:**
  - Automated unit & route integration tests with **Vitest** (`services/core/tests/`, `website/tests/`).
  - Ramped load testing with **k6** (`scripts/load/load-test.js`).
  - Centralized structured Cloud Logging viewer in `/admin` (`GET /admin/logs` via `@google-cloud/logging`).
- **Novel Design & Usefulness:** Built for real robotics competition workflows (VEX U engineering notebooks, rubric grading, and public team portfolios).

---

## 5. Performance & Scalability Report

Load testing was performed using **k6** (`scripts/load/load-test.js` + `scripts/load/run-load-report.py`) with a 90-second ramp to a peak of 100 virtual users. This run measured `GET /health`, `GET /user/me`, and `GET /org`; it did not measure notebook or entry endpoints or WebSocket traffic.

- **Full Report:** [scripts/load/load-report.md](../scripts/load/load-report.md)
- **Results:** 16,284 HTTP requests, 0% failed, and 180.43 requests per second.
- **Overall HTTP latency:** 77.33 ms average, 174.63 ms p95, and 624.81 ms maximum.
- **Endpoint p95:** 162.38 ms for health, 173.51 ms for the user profile, and 183.58 ms for the organization list. Results do not establish latency for endpoints that were not tested.

---

## 6. Application Snapshots

### Sign-In
Email/password, Passkey, and OAuth social sign-in (Google, GitHub, Discord, LinkedIn) backed by Better Auth.

![Sign-In](screenshots/sign_in.png)

### Home & Organization Workspace
Organization switcher and notebook explorer for managing team engineering notebooks.

![Home & Organization Workspace](screenshots/home.png)

### Collaborative Entry Editor
Real-time collaborative rich-text editor (TipTap + Yjs over WebSockets) with engineering notebook formatting, code blocks, math, and tables.

![Collaborative Entry Editor](screenshots/entry.png)

### Calendar View
Chronological calendar view of notebook entries by date.

![Calendar View](screenshots/calendar.png)

### Server-Side PDF Compile
On-demand XeLaTeX compilation in the `compile` worker with live PDF preview and versioned exports.

![Server-Side PDF Compile](screenshots/compile.png)

### AI Judge & Rubric Evaluation
Automated rubric-based notebook grading powered by the `judge` worker and Gemini inference.

![AI Judge & Rubric Evaluation](screenshots/judge.png)

### Admin Usage Metrics & Logs
Platform-wide endpoint usage statistics, latency percentiles, and structured logs on `/admin`.

![Admin Usage Metrics & Logs](screenshots/logs.png)

---

## 7. Project Post-Mortem

- **What went well:** Separating `compile` (heavy TeX Live) and `judge` (AI) into Pub/Sub-triggered Cloud Run workers kept `core` fast and `min_instances = 0` kept idle costs near zero.
- **Challenges & fixes:**
  - Next.js `NEXT_PUBLIC_*` build-time baking was replaced with runtime config in `app/layout.tsx` (`force-dynamic`) so one Docker image works across environments.
  - Cloud Run IAM (`roles/iam.serviceAccountTokenCreator` and `roles/logging.viewer`) required explicit per-service-account bindings in Terraform.

---

## 8. Feedback on the Assignment

I had a lot of fun converting the existing SPA I made for MSOE robotics into a full-scale cloud service. Taking a tool that originally ran entirely in the browser and re-architecting it into a multi-service cloud application forced me to think through real-world trade-offs around state, latency, security, and cost.

I learned a lot and used many of the concepts we covered in class, including REST API design, event-driven workers with Pub/Sub, WebSocket-based real-time collaboration, role-based access control, containerization, and load testing under concurrency. Seeing those pieces come together in a live GCP deployment (with Cloud Run, Firestore, GCS, and Terraform) made the course material click in a way that smaller isolated exercises wouldn't have.

I also really liked the amount of flexibility we had to pursue whatever project we wanted. Being able to build something genuinely useful for my robotics team kept me motivated to go beyond the minimum requirements and polish the architecture, observability, and user experience.
