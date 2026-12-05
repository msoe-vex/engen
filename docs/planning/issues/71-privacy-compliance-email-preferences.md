# #71 — Privacy, legal compliance & email preferences

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/71
- **Priority:** P3
- **Status:** Open — product work in flight on `feat/p3-remaining-issues`; **Codex token/redaction/compliance design locks documented here** (docs-only step; do not ship redesign in this commit).

## Goal

Address privacy, legal compliance, and email-preference gaps across the website, Core API, and transactional emails (self-hosted fonts, age copy, copyright/takedown, future billing disclosure, unsubscribe + account email preferences).

## Recommended compliance target (locked; aligns with closed #48)

**FERPA-minded privacy hygiene + accurate ToS/Privacy claims** for a school/robotics cloud notebook.

Prefer education-record–adjacent data hygiene and claim↔product honesty over a full GDPR/COPPA certification program in the next engineering tranche. **Formal DPA, EU GDPR readiness, and certified COPPA remain deferred** unless later locked (same disposition as closed [#48](https://github.com/msoe-vex/engen/issues/48)).

---

## Product checklist (existing scope)

### 1. Self-host fonts
No runtime requests to `fonts.googleapis.com` / `fonts.gstatic.com`.

### 2. Minimum age / children’s privacy
Terms & Privacy state 13+ (or jurisdictional minimum); underage accounts removed. Do **not** claim a certified COPPA program.

### 3. Copyright / takedown
Operator contact + takedown workflow; formal DMCA agent designation is an operator decision (see ops runbook). Upload-rights responsibilities in Terms.

### 4. Future auto-renewal disclosure
Document in developer docs only until subscriptions exist; do not pretend subscriptions exist in live Terms.

### 5. Email preferences + unsubscribe
Account UI + delivery enforcement; non-essential emails carry preferences/unsubscribe links; security/verification messages remain mandatory.

---

## URL tokens & redaction (Codex design lock)

Earlier “ban tokens in URLs” was too broad. Tokens in URLs are sometimes appropriate (especially email links). Tradeoff: URLs appear in browser history, server/proxy logs, and monitoring. HTTPS alone does not prevent that. Ref: OWASP information exposure through query strings.

### Two cases for this app

| Case | Guidance |
| --- | --- |
| **Unsubscribe links** | Narrowly scoped token in a link is reasonable (recipient may lack an account). Token must only allow unsubscribing **one address** from **one category**. **GET must never change the preference**; confirmation / mailbox provider should **POST**. Email-client one-click unsubscribe: **RFC 8058** uses HTTPS URL with enough info to identify recipient and list. |
| **Login, password reset, or other sensitive actions** | Short-lived, **single-use** tokens. Avoid logging the full URL. Compromise impact is much greater than unsubscribe. |

### Distinguish token classes

| Token class | Lifetime / reuse | Logging | Mutation via GET? |
| --- | --- | --- | --- |
| Unsubscribe (email prefs) | Explicit lifetime + reuse policy (see redesign) | Redact query token in app + infra logs | **No** — GET read-only; POST to change |
| Login / session / password reset / email verify | Short-lived, one-time where applicable | Never log full URL or Authorization | **No** for state-changing actions |

---

## Current unsubscribe token behavior (finding)

**Code surveyed:** `services/core/src/notifications/emailPreferences.ts` on `feat/p3-remaining-issues` (landed in commit `8401d22` / tip `ab0b4af`). **Not on `main` yet.**

| Property | Current behavior |
| --- | --- |
| Construction | `createUnsubscribeToken(email, category)` → `base64url(JSON({ email, category })) + "." + HMAC-SHA256(payload)` |
| Signing | HMAC with `EMAIL_UNSUBSCRIBE_SECRET` or `INTERNAL_SERVICE_SECRET` (dev fallback string if unset) |
| Email in token | **Normalized email inside Base64url JSON** — readable after decode (not encrypted) |
| Scope | Correctly limited to **one address + one category** (`orgInvites` \| `commentMentions`) |
| Expiry | **None** |
| One-time use | **No** — same link remains valid; can be reused after the user opts back in |
| GET `/email/unsubscribe` | Validates token; returns `{ category }` only — **non-mutating** (good) |
| POST `/email/unsubscribe` | Validates token; sets preference `false` for that category |
| Preference store | `emailPreference/{sha256(email)}` merge docs with boolean flags (default opt-in) |

### Logging redaction today

| Layer | Behavior |
| --- | --- |
| Core Fastify logger (`feat/p3`) | Redacts `req.headers.authorization`, `req.headers.cookie`, and censors `req.url` unsubscribe query (`/email/unsubscribe?…` → `[redacted]`) |
| Core Fastify logger (`main`) | Redacts auth + cookie headers only — **no URL-token censor yet** |
| Console notification adapter | Redacts `token=` in logged text bodies |
| Request bodies | Not logged by default in Fastify config (keep it that way) |

---

## Redesign target (document only — do not ship in this step)

When hardening email prefs / unsubscribe (follow-on to or as part of finishing #71):

1. **Opaque random token** in the URL; store only its **hash** with **address + category** (and metadata).
2. Make **lifetime** and **reuse** behavior explicit (e.g. expire after N days; rotate on preference change; decide whether opt-back-in invalidates old links).
3. Keep **GET non-mutating**; **POST** (and RFC 8058 one-click POST) for preference change.
4. Support RFC 8058 one-click notes for mailbox providers without expanding token privilege beyond one address + category.
5. **Redact** sensitive headers and URL tokens at application **and** infrastructure layers.
6. **Do not log request bodies by default.**
7. Defense in depth **without** banning useful email unsubscribe links.
8. Keep login/reset/verify tokens on the stricter short-lived / single-use track — do not reuse the unsubscribe token design for those.

---

## Acceptance criteria

- [ ] Fonts self-hosted (no Google Fonts IP leakage).
- [ ] Age / children’s privacy language accurate; no certified-COPPA over-claim.
- [ ] Copyright contact + takedown path documented/operable per operator decision.
- [ ] Future auto-renewal disclosure noted in developer docs only until billing ships.
- [ ] Email preferences UI + delivery enforcement for optional categories; security mail mandatory.
- [ ] Unsubscribe links follow Codex rules (scoped token, GET non-mutating, POST to change); redesign toward opaque hashed tokens with explicit lifetime/reuse before treating the signed-Base64 design as final.
- [ ] Sensitive URL tokens/headers redacted in logs; bodies not logged by default.
- [ ] Compliance claims match product reality under the FERPA-minded target above.

## Out of scope (this docs step)

No application or infra code changes in the docs commit. Implementation continues on the existing product branch; this file locks design constraints for that work and for follow-on hardening.
