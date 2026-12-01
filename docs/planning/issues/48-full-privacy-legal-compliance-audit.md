# #48 — Full privacy, legal & compliance audit

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/48
- **Priority:** P2
- **Status:** Implemented on branch `cursor/48-privacy-compliance-fixes-e986` (merge to `microservices`)
- **Branch policy:** Feature branch off `microservices`, then merge.

## Details (original)

Verify `docs/legal/` & `website/src/content/legal/`, account/org deletion & export, and US/international compliance (CCPA/CPRA, CAN-SPAM, COPPA, GDPR, transactional vs notification email unsubscribe).

---

## Compliance target (locked)

**FERPA-minded privacy hygiene + accurate Terms/Privacy claims.** Deferred: full GDPR, COPPA certification, CCPA DNS UI, marketing unsubscribe, formal DPA.

See [NFR-compliance](../../specs/quality/NFR-compliance.md).

---

## Findings disposition (P1–P9)

| ID | Disposition | What we did |
| --- | --- | --- |
| P1 | **Fixed** | Self-service `DELETE /user/me` + website `DELETE /api/account` + Account → Security UI; sole-owner 409; Privacy/ToS §7 aligned |
| P2 | **Fixed (claims)** | Privacy/ToS distinguish org/notebook purge vs account membership wipe; org delete already purges GCS |
| P3 | **Fixed (copy)** | Privacy §7: notebook-level export only (not full DSAR) |
| P4 | **Fixed** | Privacy §6: Resend + Vertex when used |
| P5 | **Fixed (copy)** | Explicit non-claim of COPPA certification; supervision hygiene kept |
| P6 | **Fixed (copy)** | Transactional-only email stance in Privacy §4 |
| P7 | **Fixed (docs)** | NFR-compliance target + retention stub; GDPR deferred |
| P8 | **Accepted** | WIF claim remains accurate |
| P9 | **Fixed** | NFR Related links → `architecture/` / `reference/` |

---

## Acceptance

- [x] Compliance target recorded as FERPA-minded hygiene + accurate legal claims
- [x] Legal pages reviewed against product; mismatches resolved
- [x] Account/org deletion & export story verified / claims gated
- [x] Subprocessor list complete (Resend / Vertex)
- [x] Transactional vs marketing email stance documented
- [x] NFR-privacy / NFR-compliance updated; no over-claims remaining
