# #47 — Full security audit

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/47
- **Priority:** P2
- **Status:** Open — **read-only audit documented**. **No must-fix in this step** (findings → later issues / implementation).
- **Branch policy:** Stay on `microservices` (locked).
- **Survey tip:** `microservices` @ `7e1ed39` (Core RBAC/auth, internal auth, public routes, Terraform IAM, NFR-security, security-route-checklist). Not a penetration test; code/docs evidence.

## Details (original)

Audit auth/sessions, RBAC/tenant isolation, internal auth, XSS/SSRF/LaTeX sandboxing, and Terraform/IAM least privilege.

---

## Findings / Current state

### Theme coverage

| Theme | Snapshot | Severity lean |
| --- | --- | --- |
| **Auth / sessions** | Better Auth on website + Core `AuthPort` / bearer (FR-auth, NFR-security). Passkeys/MFA/OAuth documented. Session rate limit in-memory per instance. | Medium (multi-instance rate-limit gap) |
| **RBAC / tenant isolation** | Central `rbac.ts`; restricted notebooks; service_admin bypass. **Alumni status not enforced** in `requireOrgMember` despite checklist. Public routes gated on `publicPage.visibility` / share links — needs systematic tests. | **High** (alumni write hole if status used in prod); Medium (isolation test debt) |
| **Internal auth** | `assertInternalSecret` fail-closed; prod boot requires `INTERNAL_SERVICE_SECRET`; insecure escape only `NODE_ENV=development\|test` + `ALLOW_INSECURE_INTERNAL=1`. | Low if prod secret always set; confirm env in deploy |
| **XSS** | TipTap HTML rendering client-side; security headers on Core (`X-Content-Type-Options`, `X-Frame-Options`, etc.). Dedicated CSP / sanitizer review not completed this pass. | Medium (needs deeper review) |
| **SSRF** | No full fetch-by-URL attack surface audit this pass; Judge/AI and any URL-ingest paths need explicit review later. | Medium (unverified) |
| **LaTeX sandbox** | Compile worker XeLaTeX on Cloud Run; trust boundary = Pub/Sub + internal secret + no public invoker. Shell-escape / `\write18` posture not verified in this docs pass. | Medium (unverified) |
| **Terraform / IAM** | Compute **default SA** used broadly (Run, Pub/Sub pub/sub, Secret accessor, token creator self-binding). `allUsers` `run.invoker` on **website, core, collab** (app-layer auth expected). Compile/judge **not** public invokers. | Medium (broad SA); Low–Med (public invoker by design) |
| **Rate limits** | Auth session, invites, secondary email, primary resend — in-memory per instance (NFR-security gap). | Medium |
| **Prior residue** | Project store remediation notes are historical — do not treat as current without re-check. | Info |

### Ranked findings (audit-only)

| ID | Severity | Finding | Evidence | Recommended fix (later) |
| --- | --- | --- | --- | --- |
| S1 | **High** | Alumni `status` ignored by `requireOrgMember`; `allowAlumni` unused in body | `services/core/src/rbac.ts`; checklist claims `alumni_readonly` | Enforce status; return 403 on write; add tests |
| S2 | Medium | In-memory rate limits ineffective across Cloud Run instances | `rateLimit.ts`, NFR-security Gaps | Shared store (Memorystore/Firestore) or edge limits for sensitive routes |
| S3 | Medium | Default compute SA shared across services + token creator self-binding | `infra/terraform/main.tf` | Per-service SAs + least-privilege roles |
| S4 | Medium | `allUsers` invoker on Core/Collab — security depends entirely on app auth | TF IAM members | Keep only if intentional; ensure no unauthenticated mutating routes; consider Cloud Armor / IAP later |
| S5 | Medium | XSS/CSP/TipTap sanitization not fully audited | Website editor stack | Threat review + CSP headers + sanitizer inventory |
| S6 | Medium | LaTeX / compile sandbox flags not verified | compile service | Document allowed engines/flags; disable shell-escape if not already |
| S7 | Medium | SSRF / outbound URL fetch surfaces not inventoried | Judge, AI, asset URL paths | Explicit allowlist / block private IP ranges |
| S8 | Low | Pub/Sub push has no DLQ in TF — retry storms | subscriptions in TF | DLQ + alerting |
| S9 | Low | Doc path drift (`01-requirements` vs `docs/specs`) in some NFR links | NFR-security Related links | Fix pointers when touching docs |
| S10 | Info | Restricted-notebook team membership checks can N+1 | `canAccessNotebook` | Prefetch team ids (list path already sometimes preloads) |

### What looks sound

- Internal secret fail-closed + production boot fatal if unset.
- Compile/judge not publicly invokable via `allUsers`.
- Firestore client rules deny; server Admin/SDK in adapters only (NFR-security).
- Public org page checks visibility before returning sections.
- Security headers and non-echoing 5xx on Core (NFR-security Hardening).

---

## Decisions (locked for this tranche)

1. **Audit-only** — document findings; **no must-fix** in this step.
2. Depends on #46 product locks for final “RBAC pass/fail”; alumni gap is valid **now** regardless.
3. Critical/High disposition for later: file follow-ups or fix in a dedicated implementation tranche after Andrew prioritizes.

---

## Recommended next steps

1. Fix **S1 alumni** promptly (shared with #46) even if full RBAC redesign waits.
2. After #46 matrix lock, re-verify tenant isolation chapter and add contract tests.
3. Schedule deeper XSS/SSRF/LaTeX reviews (S5–S7) as separate spikes if needed.
4. Plan least-privilege SA split (S3) as infra follow-up — still no must-fix here.
5. Update NFR-security Gaps + security-route-checklist when fixes land.

---

## Acceptance for later implementation

- [ ] Ranked findings dispositioned (fix / defer / accept risk) with owners.
- [ ] Auth/session, RBAC/tenancy, internal auth, XSS/SSRF/LaTeX, TF/IAM each covered or N/A with evidence.
- [ ] Alumni write actually 403 in automated tests.
- [ ] NFR-security + route checklist updated to match reality.
- [ ] No silent close of High findings without disposition.
