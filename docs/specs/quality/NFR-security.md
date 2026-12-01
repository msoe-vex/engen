# NFR-security: Security & tenancy

Status: current  
Related: [tenancy-acl](../../architecture/tenancy-acl.md), [FR-auth](../features/FR-auth.md), [FR-orgs](../features/FR-orgs.md), [security-route-checklist](../../ops/security-route-checklist.md), [#47](../../planning/issues/47-full-security-audit.md)

## Requirement

- Clients never access metadata/object stores with user credentials; Admin/server SDKs only inside Core/Collab **adapters** (`firestore.rules` deny for Firestore).
- Every Core mutating route authenticates and authorizes org/notebook access (restricted mode respected).
- Collab WSS authenticates unless explicitly disabled for local smoke (`COLLAB_AUTH_DISABLED`).
- Invites expire and optionally bind to a **verified** email (primary or secondary — [FR-auth](../features/FR-auth.md)).

## Current implementation

Identity bearer → Core `AuthPort` (Firebase adapter); Firestore paths for metadata; invite `expiresAt` + email match. Ports expansion: [ADR-009](../../architecture/decisions/ADR-009-platform-ports.md).

Org RBAC is **role-only** (`owner` / `admin` / `member`); alumni `status` is cosmetic (#61). Notebook create/settings/contributors are **admin+**; Compile/Judge are rate-limited (#46).

## Verification

- Attempt restricted notebook without grant → omitted from list / 403
- Accept expired invite → 400
- Firestore client SDK write from browser → denied by rules
- Org member cannot create notebook / PATCH settings → 403
- Compile worker XeLaTeX runs with `-no-shell-escape`

## Gaps

- Finer per-entry ACLs not required yet
- In-memory rate limits are per Core instance (Cloud Run multi-instance is best-effort) — #47 S2 deferred
- Shared default compute SA across services — #47 S3 deferred
- XSS/CSP/TipTap deep review — #47 S5 deferred
- Pub/Sub DLQ — #47 S8 deferred

## Hardening (current)

- Internal routes require `INTERNAL_SERVICE_SECRET` (fail closed; see [security-route-checklist](../../ops/security-route-checklist.md))
- Zod validation on invites, secondary email, entry create/patch
- Rate limits on auth session, invites, secondary-email send, compile/judge enqueue
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store`
- 5xx responses do not echo internal exception messages
- XeLaTeX: `-no-shell-escape` (#47 S6)

## Accepted risks (#47)

- **`allUsers` `run.invoker` on website / core / collab** — intentional for public HTTP; security relies on app-layer bearer auth. Compile and judge services are **not** public invokers (Pub/Sub OIDC only).
