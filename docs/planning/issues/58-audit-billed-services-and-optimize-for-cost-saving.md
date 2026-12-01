# #58 — Audit billed services and optimize for cost savings

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/58
- **Priority:** P2
- **Status:** Open — **report-only tranche complete** (inventory + recommendations). **Do not implement cost cuts in this step.**
- **Branch policy:** Stay on `microservices` (locked).
- **Survey tip:** `microservices` @ `7e1ed39` (Terraform / guides / Core env). Live GCP Billing export not available in this audit — recommendations are code/infra-evidence based.

## Details (original)

Audit all billed GCP and external services (Cloud Run, Firestore, GCS, Pub/Sub, Artifact Registry, Secret Manager, Resend, AI providers) and identify cost-saving optimizations (instance sizing, min_instances, storage lifecycle policies, query/read reduction, caching).

---

## Findings / Current state (cost inventory)

### Inventory vs Terraform (`infra/terraform/main.tf`)

| Service | In TF / product | Current posture | Cost notes |
| --- | --- | --- | --- |
| **Cloud Run** — `core`, `collab`, `website` | Yes | `min_instance_count = 0`, `max = 5`; no explicit CPU/memory block (platform default) | Scale-to-zero intentional; idle ≈ $0 for instances. Cold starts on first hit. |
| **Cloud Run** — `compile` | Yes | `min = 0`, `max = 3`; **2 CPU / 2Gi**; timeout 600s | Heaviest worker; cold start + XeLaTeX dominate latency/cost when busy. |
| **Cloud Run** — `judge` | Yes | `min = 0`, `max = 3`; **1 CPU / 1Gi**; timeout 600s | AI path may add external provider spend beyond Run. |
| **Firestore** | Native `(default)` in `var.region` | Metadata, Better Auth collections, indexes for `verification` | Pay-per-read/write/storage. List/ACL walks and restricted-notebook team checks can amplify reads. |
| **GCS** `${project}-notebook-assets` | Uniform bucket ACL; CORS for app domain + localhost | Lifecycle: **AbortIncompleteMultipartUpload age=1 only** — no age/Nearline/Coldline for exports/blobs | Object storage + egress; old PDFs/exports can accumulate forever. |
| **Pub/Sub** | Topics `notebook-jobs-compile`, `notebook-jobs-judge`; **push** subscriptions to Cloud Run URIs (OIDC via compute SA); ack 600s | No DLQ / retry policy resource in surveyed TF | Idle cost low; failed push retries can re-wake workers. Guide text still says “pull” in places — doc drift vs TF push. |
| **Artifact Registry** | `engineering-notebook` Docker repo | Cleanup: delete untagged >7d; keep 5 most recent tagged | Already has retention hygiene. |
| **Secret Manager** | Single `engen-app-secrets` (ADR-011) | One secret shell; CI sync; compute SA accessor | Already collapsed — low ongoing cost vs prior multi-secret layout. |
| **Resend** | `NOTIFICATION_PROVIDER=resend` on Core TF; key in secrets JSON | Transactional: invites, verify, mentions / OTP (FR-notifications) | Per-email pricing; volume tied to invites + verification, not marketing. |
| **AI providers** | Judge / GenAI (BYOK local + optional Vertex/server) | Usage metering / hard caps not defined in surveyed TF | Variable; BYOK shifts cost to user keys when used. |

### What already looks cost-conscious

1. **All Cloud Run services `min_instances = 0`** — matches guide goal of idle hosting near $0.
2. **Compile/judge not given `allUsers` invoker** — workers woken by Pub/Sub OIDC, not public HTTP traffic.
3. **Artifact Registry cleanup policies** already prune untagged images and cap tagged history.
4. **Secret Manager collapsed** to one JSON secret (fewer versions/IAM bindings).
5. **No always-on VMs / GKE** in surveyed stack.

### Primary spend drivers to validate in Billing (when live data available)

1. **Cloud Run request-time / CPU for `compile` and `website`/`core` under traffic** — compile 2 CPU jobs; website SSR + Better Auth.
2. **Firestore reads** — org notebook lists with restricted ACL + per-team membership gets; cascade/admin walks.
3. **GCS storage growth** — exports, Yjs snapshots, rubric sources, images without lifecycle aging.
4. **Resend** — invite + verification spikes at season start.
5. **AI inference** — Judge/GenAI when server-side keys used.

### Recommendations (report only — do **not** implement in this tranche)

| Priority | Lever | Expected impact | Risk | Change locus (later) |
| --- | --- | --- | --- | --- |
| A | Capture 14–30d Billing export / Cost table by service | Unblocks data-driven cuts | None (read-only) | Ops / GCP console |
| B | Add GCS lifecycle for old exports/previews (e.g. Nearline after N days, delete drafts after M) | Storage $ ↓ | Breaking old share links if deleted too aggressively | `infra/terraform` bucket lifecycle |
| C | Confirm AR cleanup is applied in live projects | Image storage ↓ | Deleting a tag still referenced by a revision | AR policies (already in TF) |
| D | Profile Firestore hot paths (restricted ACL team N+1; list amplification) | Read $ ↓ | Correctness if caching stale ACL | Core queries / `#46` ACL design |
| E | Avoid raising `min_instances` unless p95 cold-start SLOs require it | Keeps idle ≈ $0 | Latency if left at 0 | Cloud Run scaling |
| F | Optionally lower compile CPU/memory only after measuring job wall time | Run $ ↓ | Longer compiles / OOM | `compile` resources block |
| G | Cap / meter server-side AI; prefer BYOK | Inference $ ↓ | Feature UX | Judge / GenAI env + product |
| H | Document Resend volume; keep transactional-only | Predictable email $ | — | Ops note + FR-notifications |
| I | Add Pub/Sub DLQ + alert (ops) | Avoid silent retry storms waking workers | Extra topic | TF subscriptions |

---

## Decisions (locked for this tranche)

1. **Report-only** — inventory + recommendations only; **no Terraform / query / product cost implementations** in this step.
2. Execution order among P2 issues: **#58 → #46 → #47 → #48**.
3. Stay on **`microservices`**; no feature branch for this docs work.

---

## Recommended next steps (later implementation)

1. Pull live Billing for the same services listed above; attach a short baseline snapshot to this issue.
2. Open follow-up issues (or expand this one) for approved levers — start with **GCS lifecycle** and **Firestore read profiling** if Billing confirms them.
3. Re-run inventory after any TF change; keep an ops “cost posture” note in `docs/ops/` or extend `external-services-setup.md`.

---

## Acceptance for later implementation

- [ ] Live Billing baseline (window + top services) attached or linked.
- [ ] Ranked optimizations accepted/rejected by owner with risk notes.
- [ ] Any approved infra/query changes land with tests/docs; measure before/after where feasible.
- [ ] Do **not** treat this report-only comment as closing #58 until owner accepts the artifact or implementation follow-ups are filed.
