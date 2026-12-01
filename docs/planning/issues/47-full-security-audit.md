# #47 — Full security audit

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/47
- **Priority:** P2
- **Status:** Open — **implementation tranche in progress** on `cursor/security-audit-47-e986` (audit report was earlier; now fixing / dispositioning findings).
- **Depends on:** #46 matrix locked (closed); #61 alumni cosmetic.

## Details (original)

Audit auth/sessions, RBAC/tenant isolation, internal auth, XSS/SSRF/LaTeX sandboxing, and Terraform/IAM least privilege.

---

## Finding dispositions

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| S1 | High → **Resolved** | Alumni treated as ACL gap | **Product lock (#61):** alumni is cosmetic only. Dead `allowAlumni` removed; checklist no longer claims `alumni_readonly`. |
| S2 | Medium | In-memory rate limits per instance | **Defer** — acceptable v1; revisit Memorystore/edge if abuse shows up. Documented in NFR-security Gaps. |
| S3 | Medium | Shared default compute SA | **Defer** — infra follow-up (per-service SAs). |
| S4 | Medium | `allUsers` invoker on website/core/collab | **Accept risk (intentional)** — app-layer bearer auth; compile/judge not public. Documented in NFR + checklist. |
| S5 | Medium | XSS/CSP/TipTap not fully audited | **Defer** — separate spike. |
| S6 | Medium | LaTeX shell-escape | **Fixed** — XeLaTeX invoked with `-no-shell-escape`. |
| S7 | Medium | SSRF surfaces not inventoried | **Partial** — inventory in this issue; no user-URL fetch in Judge worker found; Core AI/Judge use provider APIs not arbitrary URLs. Deeper allowlist later if URL ingest added. |
| S8 | Low | Pub/Sub no DLQ | **Defer** — ops follow-up. |
| S9 | Low | Doc path drift in NFR links | **Fixed** — NFR-security Related links point at `docs/architecture` / `docs/ops`. |
| S10 | Info | Restricted ACL team N+1 | **Accept / later** — list path already preloads; per-get loop OK at current scale. |

### Theme coverage (updated)

| Theme | Status |
| --- | --- |
| Auth / sessions | Sound; rate-limit multi-instance gap = S2 defer |
| RBAC / tenant isolation | #46 matrix + alumni cosmetic; isolation contract tests still useful |
| Internal auth | Sound (fail-closed) |
| XSS | S5 defer |
| SSRF | S7 inventory done; no raw URL fetch in judge |
| LaTeX sandbox | S6 fixed (`-no-shell-escape`) |
| Terraform / IAM | S3 defer; S4 accept |
| Rate limits | S2 defer; compile/judge per-uid limits from #46 |

---

## This tranche changes

1. Strip dead `allowAlumni` from Core RBAC (S1).
2. XeLaTeX `-no-shell-escape` (S6).
3. Fix NFR-security doc links + document S4 accepted risk (S9 / S4).
4. Re-park #58 Not planned in backlog; close #46 and remove from P2.

## Still open (optional before close)

- [ ] Public vs private isolation contract tests (assets/org detail when public page off)
- [ ] CSP / TipTap sanitizer spike (S5) — or file follow-up
- [ ] Per-service SA TF (S3) — or file follow-up
- [ ] Pub/Sub DLQ (S8) — or file follow-up

---

## Acceptance

- [x] Ranked findings dispositioned (fix / defer / accept) — no silent High
- [x] Themes covered or deferred with evidence
- [x] Alumni dispositioned cosmetic (#61) — not write-403
- [x] NFR-security + route checklist match reality
- [ ] Close #47 when optional items deferred to follow-ups or done
