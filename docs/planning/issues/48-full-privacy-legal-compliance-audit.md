# #48 — Full privacy, legal & compliance audit

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/48
- **Priority:** P2
- **Status:** Open — **read-only audit documented**. **No must-fix in this step** (copy/product alignment later).
- **Branch policy:** Stay on `microservices` (locked).
- **Survey tip:** `microservices` @ `7e1ed39` (website legal MD, NFR-privacy/compliance, account/org delete paths, notifications/Resend).

## Details (original)

Verify `docs/legal/` & `website/src/content/legal/`, account/org deletion & export, and US/international compliance (CCPA/CPRA, CAN-SPAM, COPPA, GDPR, transactional vs notification email unsubscribe).

---

## Recommended compliance target (locked recommendation)

**Target posture for ENGen:** **FERPA-minded privacy hygiene + accurate Terms/Privacy claims**, for a school/robotics **cloud notebook** product.

| Pillar | Meaning for ENGen |
| --- | --- |
| **FERPA-minded hygiene** | Treat student/team notebook content and rosters as education records–adjacent: clear data maps (Auth / Firestore / GCS / email), least exposure, org-admin control over student data, no sale/ads use of student content, documented subprocessors & US region (`us-central1`), deletion/export paths that work as claimed. **Not** a claim of formal FERPA institutional compliance or school-official designation unless counsel/customers require that later. |
| **Accurate ToS/Privacy** | Every user-facing claim (deletion, export, AI training, subprocessors, age/supervision, email types) must match implemented product behavior — fix **copy or code**, never leave mismatch. |
| **Explicitly deferred (unless later locked)** | Full GDPR readiness program, formal DPA/SCC package, certified COPPA program / age gate product, CCPA “Do Not Sell” UI (already claim no sale — keep honest), marketing unsubscribe flows (no marketing product today). |

NFR-compliance already names FERPA/GDPR reviews as future work; this target **prioritizes FERPA-minded US education/robotics hygiene over EU GDPR program build-out** for the next engineering tranche.

---

## Findings / Current state

### Legal surfaces

| Surface | Location | Notes |
| --- | --- | --- |
| Privacy Policy | `website/src/content/legal/privacy-policy.md` → `/privacy` | Live canonical |
| Terms of Service | `website/src/content/legal/terms-of-service.md` → `/terms` | Live canonical |
| `docs/legal/*` | Pointers to website content | OK if kept in sync |
| NFR-privacy / NFR-compliance | `docs/specs/quality/` | Compliance status **partial**; gaps: retention SLA, residency, formal DPA |

### Claim ↔ product mismatches / gaps

| ID | Severity | Claim or expectation | Product reality | Disposition later |
| --- | --- | --- | --- | --- |
| P1 | **High** | Privacy §7 / ToS §7: account deletion / purge when account deleted | **No** self-service `DELETE /user/me` account wipe in Core user routes; only admin/dev cascade (`DELETE /admin/users/:uid` + website admin) | Implement self-service **or** soften legal copy |
| P2 | High | “Associated metadata and stored assets are purged” on account/org delete | Org delete + notebook purge paths exist; **full** cascade quality depends on P1 #33 work — verify before asserting | Gate claims on cascade tests |
| P3 | Medium | Portability via notebook export | ZIP/PDF/LaTeX exports exist — **not** a full account DSAR package | Clarify in Privacy (notebook-level export) or add account export |
| P4 | Medium | Subprocessors listed: GCP + OAuth | **Resend** used for transactional email in prod TF — **missing** from Privacy §6 | Add Resend (and any AI providers when server-side) |
| P5 | Medium | COPPA / minors: supervision language | Advisory only — no age gate, parental consent flow, or verified COPPA program | Keep as hygiene language under FERPA-minded target; don’t over-claim “COPPA compliant” |
| P6 | Low | CAN-SPAM / unsubscribe | Transactional-only (invites, verify, mentions) via NotificationPort/Resend; **no** marketing list surveyed | Document transactional stance; add unsubscribe only if marketing starts |
| P7 | Low | GDPR / CCPA checklists | NFR-compliance partial; no retention SLA, no formal DPA, US-region honesty present | Defer full GDPR; keep CCPA “no sale” accurate |
| P8 | Info | Security §8 mentions WIF eliminating static credentials | Aligns with deploy guide WIF — good | Keep accurate |
| P9 | Info | Doc path drift in some NFR “Related” links | Old `01-requirements` / `02-architecture` styles | Fix when editing |

### Data map (for FERPA-minded reviews)

| Store | What lives there |
| --- | --- |
| Better Auth / user docs | Identity, sessions, profile defaults |
| Firestore | Org/notebook metadata, members, invites, jobs meta — **not** TipTap bodies |
| GCS | Entries/Yjs, images, PDFs, rubric sources |
| Resend | Email addresses + transactional content |
| AI (optional) | Prompt/context for Judge/GenAI when invoked — Privacy claims no public training |

---

## Decisions (locked for this tranche)

1. **Audit-only** — findings in issue details; **no must-fix** (no legal copy edits or deletion UX in this step unless a later tranche is opened).
2. **Compliance target recommendation:** FERPA-minded privacy hygiene + accurate ToS/Privacy claims (see above).
3. Depends on cascade quality (P1 #33) and RBAC/public isolation (#46/#47) for deletion/export confidence.

---

## Recommended next steps

1. Align Privacy/ToS with product: either ship self-service account delete + verified org/account purge **or** rewrite §7 claims.
2. Add **Resend** (and AI subprocessors if applicable) to Privacy §6.
3. Clarify export as notebook-level portability; file account-level DSAR only if target expands.
4. Write a short retention/deletion SLA stub under NFR-compliance once cascades are proven.
5. Do **not** market “GDPR ready” / “COPPA certified” under the locked target without a separate program.
6. Update NFR-privacy / NFR-compliance gap lists when copy or code changes land.

---

## Acceptance for later implementation

- [ ] Compliance target recorded as **FERPA-minded hygiene + accurate legal claims** (or explicitly overridden by owner).
- [ ] Legal pages reviewed against product; mismatches resolved (copy **or** code).
- [ ] Account/org deletion & export story verified or gap-filed with priority.
- [ ] Subprocessor list complete (incl. Resend / AI as used).
- [ ] Transactional vs marketing email + unsubscribe stance documented.
- [ ] NFR-privacy / NFR-compliance updated; no over-claims remaining.
