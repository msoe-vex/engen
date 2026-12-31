# Core security route checklist

Related: [NFR-security](../specs/quality/NFR-security.md), [env-vars](../reference/env-vars.md), [tenancy-acl](../architecture/tenancy-acl.md), [security audit #47](./security-audit-47.md).

## Public (no user bearer)

| Route | Auth |
| --- | --- |
| `GET /health` | none |
| `GET /auth/session` | bearer (rate-limited per IP) |
| Public org/notebook routes (`registerPublicRoutes`) | slug / public key rules |
| Static asset routes | as registered |

## Cloud Run invokers (#47 S4 — accepted)

| Service | Public invoker | Runtime SA (#47 S3) |
| --- | --- | --- |
| website, core, collab | `allUsers` (app-layer auth) | `engen-run-{website,core,collab}` |
| compile, judge, backup | **No** — Cloud Tasks OIDC via `engen-cloud-tasks` on the default deploy path; Pub/Sub OIDC via `engen-pubsub-push` remains for rollback | `engen-run-{compile,judge,backup}` |

See also [xss-csp-tiptap-audit](./xss-csp-tiptap-audit.md) (S5 accepted residual) and [async-jobs](../architecture/async-jobs.md) (S8 DLQ → failJob).

## Authenticated (Firebase / Better Auth bearer)

Scoped under `requireAuth`: user, org, judge user, AI complete, admin.

## Internal (`X-Internal-Secret`)

Fail closed unless `NODE_ENV=development|test` **and** `ALLOW_INSECURE_INTERNAL=1`.

| Surface | Notes |
| --- | --- |
| `/internal/jobs/*` | worker progress/complete/fail |
| `POST /internal/jobs/reconcile-dispatch` | Cloud Scheduler OIDC **or** `X-Internal-Secret` |
| `POST /internal/jobs/dead-letter` | Pub/Sub DLQ push (OIDC push SA **or** `X-Internal-Secret`); marks job failed — **no** re-dispatch (#47 S8) |
| `/internal/compile/*` | snapshot / export / progress |
| `/internal/metadata/*` | MetadataStore proxy |
| `/internal/judge/*` | rubric + score callbacks |
| `/internal/ai/*` | Vertex / BYOK complete |
| `/internal/collab/*` | authorize, yjs, flush, **connections** |
| `/internal/notify` | authenticated notification dispatch; authorization must succeed before sending |

## Rate limits (in-memory per instance)

| Key | Window | Max |
| --- | --- | --- |
| Auth session per IP | 60s | 60 |
| Invite create per uid | 60s | 10 |
| Secondary-email send per uid | 60s | 3 |
| Primary email resend per uid | 60s | 1 |
| Compile / Judge enqueue per uid (org **member**) | 5 min | 1 |
| Compile / Judge enqueue per uid (**admin+**) | 60s | 1 |

## Manual smoke

1. Without secret (and without `ALLOW_INSECURE_INTERNAL`): `POST /internal/collab/connections` → 403 `internal_secret_required` or `internal_secret_invalid`.
2. With wrong secret → 403.
3. Restricted notebook as non-allowlisted member → 403 / omitted from list.
4. Alumni status is cosmetic (#61) — write access follows `role` / notebook ACL, not `status`.
5. Public slug read OK when org visibility public.
6. Org **member** `POST …/notebooks` → 403; admin+ succeeds.
7. Org **member** PATCH notebook settings / contributors → 403; entry edit still auto-adds contributor.
8. Second compile/judge within window → 429 `rate_limited`.
