# NFR-security: Security & tenancy

Status: current  
Related: [tenancy-acl](../../architecture/tenancy-acl.md), [FR-auth](../features/FR-auth.md), [FR-orgs](../features/FR-orgs.md), [security-route-checklist](../../ops/security-route-checklist.md), [security audit #47](../../ops/security-audit-47.md), [XSS/CSP/TipTap (S5)](../../ops/xss-csp-tiptap-audit.md)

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
- Compile worker LuaLaTeX runs with `-no-shell-escape`

## Gaps

- Finer per-entry ACLs not required yet
- In-memory rate limits are per Core instance (Cloud Run multi-instance is best-effort) — #47 S2 deferred
- CSP not yet deployed — #47 S5 audited ([xss-csp-tiptap-audit](../../ops/xss-csp-tiptap-audit.md)); enforce later
- ~~Pub/Sub DLQ~~ — #47 S8 fixed (DLQ → Core failJob, no re-dispatch)

## Hardening (current)

- Internal routes require `INTERNAL_SERVICE_SECRET` (fail closed; see [security-route-checklist](../../ops/security-route-checklist.md))
- Fastify JSON Schema validates structured request bodies, query strings, and route parameters; authorization, business rules, and binary content use dedicated checks. Core disables implicit type coercion. Streaming binary parsers enforce the configured body limit even for chunked requests, and compiled PDF uploads require a PDF header. Keep the root, Core, Collab, and website lockfiles current with security fixes.
- Dependency remediation from [#72](https://github.com/msoe-vex/engen/issues/72) updated the affected lockfiles and scoped overrides. On 2026-12-06, npm audits of the root workspace, standalone Core and Collab, and website reported zero advisories. This is a point-in-time result; audit again when dependencies or advisories change. Core declares TypeScript as a development dependency because its schema-coverage test must also run after a standalone install.
- Core logs remove URL query strings and redact authentication, cookie, internal-secret, and API-key headers; email bodies are excluded by default. Infrastructure and observability systems need separate verification; see the [log-redaction runbook](../../ops/runbooks/log-redaction.md). Unsubscribe tokens are in browser fragments and API request bodies, never application request URLs.
- Rate limits on auth session, invites, secondary-email send, compile/judge enqueue
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store`
- 5xx responses do not echo internal exception messages
- LuaLaTeX: `-no-shell-escape` (#47 S6)
- Per-service Cloud Run SAs (`infra/terraform/iam.tf`) — #47 S3
- BYOK outbound `baseUrl` SSRF guard (`assertSafeOutboundUrl`) — #47 S7

## Accepted risks (#47)

- **`allUsers` `run.invoker` on website / core / collab** — intentional for public HTTP; security relies on app-layer bearer auth. Compile, judge, and backup are **not** public invokers (Pub/Sub OIDC today; Cloud Tasks OIDC after cutover). Documented in Terraform next to the IAM members.
- **TipTap / missing CSP** — schema allowlist + headers; CSP follow-up (S5 audit).
- ~~Restricted notebook team N+1 (S10)~~ — optimized via denormalized `member.teamIds` in `requireNotebookAccess`.
