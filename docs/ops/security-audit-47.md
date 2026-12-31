# Security audit #47 — closed record

- **GitHub:** https://github.com/msoe-vex/engen/issues/47 (closed)
- **Branch:** landed on `microservices`
- **Depends on:** #46 RBAC matrix (closed); #61 alumni cosmetic

Original ask: audit auth/sessions, RBAC/tenant isolation, internal auth, XSS/SSRF/LaTeX sandboxing, and Terraform/IAM least privilege.

## Decisions (locked)

| ID | Disposition | Decision / artifact |
| --- | --- | --- |
| S1 | Resolved | Alumni is **cosmetic only** (#61); no `alumni_readonly` ACL |
| S2 | **Defer / accept for v1** | In-memory rate limits stay per Core instance; Memorystore/edge later if abuse warrants |
| S3 | Fixed | Per-service Cloud Run SAs — `infra/terraform/iam.tf` |
| S4 | **Accept (intentional)** | `allUsers` invoker on website/core/collab; compile/judge/backup private (Cloud Tasks OIDC) |
| S5 | **Audited + accept residual** | [xss-csp-tiptap-audit.md](./xss-csp-tiptap-audit.md) — TipTap allowlist OK; CSP follow-up out of scope |
| S6 | Fixed | XeLaTeX `-no-shell-escape` |
| S7 | Hardened | `assertSafeOutboundUrl` on BYOK `baseUrl`; no arbitrary URL fetch without guard |
| S8 | Fixed | Delivery exhaustion fails the job in Core; Pub/Sub DLQ path removed with Cloud Tasks |
| S9 | Fixed | NFR-security / checklist paths corrected |
| S10 | Optimized | Restricted ACL uses denormalized `member.teamIds` |

## Related docs

- [NFR-security](../specs/quality/NFR-security.md)
- [security-route-checklist](./security-route-checklist.md)
- [tenancy-acl](../architecture/tenancy-acl.md)
- [async-jobs](../architecture/async-jobs.md) (DLQ)
