# #47 — Full security audit

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/47
- **Priority:** P2
- **Status:** Open — implementation on `microservices` (continuing).
- **Depends on:** #46 matrix locked (closed); #61 alumni cosmetic.

## Details (original)

Audit auth/sessions, RBAC/tenant isolation, internal auth, XSS/SSRF/LaTeX sandboxing, and Terraform/IAM least privilege.

---

## Finding dispositions

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| S1 | High → **Resolved** | Alumni treated as ACL gap | **Product lock (#61):** alumni cosmetic; dead `allowAlumni` removed. |
| S2 | Medium | In-memory rate limits per instance | **Defer** — NFR Gaps. |
| S3 | Medium | Shared default compute SA | **Fixed** — per-service SAs in `infra/terraform/iam.tf` + Cloud Run `service_account`. |
| S4 | Medium | `allUsers` invoker on website/core/collab | **Accept risk (intentional)** — TF comments + NFR/checklist; compile/judge stay private. |
| S5 | Medium | XSS/CSP/TipTap | **Audited** — [xss-csp-tiptap-audit.md](../../ops/xss-csp-tiptap-audit.md); CSP deferred; residual accepted for v1. |
| S6 | Medium | LaTeX shell-escape | **Fixed** — `-no-shell-escape`. |
| S7 | Medium | SSRF / outbound URL | **Hardened** — `assertSafeOutboundUrl` on BYOK `baseUrl`; code comments forbid future arbitrary URL fetch without the guard. |
| S8 | Low | Pub/Sub no DLQ | **Defer** — see below; TF comments mark the gap. |
| S9 | Low | Doc path drift | **Fixed**. |
| S10 | Info | Restricted ACL team N+1 | **Optimized** — `requireNotebookAccess` uses denormalized `member.teamIds` (same as list); no per-team gets. |

### What is S8?

**Pub/Sub dead-letter queue (DLQ).** Compile/judge wake via **push** subscriptions. If the worker returns errors (or is down), Pub/Sub **retries** the push. Without a DLQ, poison messages can retry for a long time, repeatedly waking Cloud Run (cost + noise). A DLQ topic + `dead_letter_policy` after N attempts parks those messages for inspection. **Deferred** — document/ops follow-up; not required to close the High findings.

### What is S10?

**Restricted-notebook team membership N+1 reads.** Org members already store denormalized `teamIds`. `requireNotebookAccess` now reuses that set (one membership read, already required for role). Fallback `canAccessNotebook` without a preload also loads `member.teamIds` once instead of N team-member gets.

---

## Theme coverage

| Theme | Status |
| --- | --- |
| Auth / sessions | Sound; S2 defer |
| RBAC / tenant isolation | #46 + alumni cosmetic |
| Internal auth | Sound |
| XSS | S5 audited; CSP defer |
| SSRF | S7 guard + comments |
| LaTeX sandbox | S6 fixed |
| Terraform / IAM | S3 fixed; S4 accept |
| Rate limits | S2 defer; compile/judge limits from #46 |

---

## Acceptance

- [x] Findings dispositioned (no silent High)
- [x] S3 per-service SAs landed in Terraform
- [x] S4 accepted + documented in TF/NFR/checklist
- [x] S5 audit doc written
- [x] S7 outbound URL guard + future-proof comments
- [x] S8 / S10 explained and deferred/accepted
- [ ] Optional later: CSP enforce, Pub/Sub DLQ, public/private isolation contract tests
