# #71 — Privacy, legal compliance & email preferences

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/71
- **Priority:** P3
- **Status:** Implemented; awaiting closure review.

## Implementation approach

- Reuse bundled fonts; document age, content rights, AI, storage, and future billing disclosures accurately.
- Enforce email preferences at delivery and provide account controls and opaque unsubscribe links; security messages remain mandatory.
- State upload-rights responsibilities in the Terms and provide an operator takedown procedure. Use the supplied copyright contact without claiming an unverified agent registration.
- Test the implementation and update the relevant feature and operations documentation.
- Replace signed unsubscribe links with opaque reusable tokens stored as hashes; keep previews non-mutating and invalidate older links on opt-in. Browser links use fragments; one-click email headers require a server-accessible token URL, which must be protected in logs.

## Current status

Local implementation covers bundled fonts, age and upload-rights copy, email preferences and opaque links, and audited takedowns for organization assets, notebook assets, and account avatars. The operator has chosen to use `accounts@msoevex.com` as the copyright contact for now without a formal DMCA agent designation; see the [takedown runbook](../../ops/runbooks/copyright-takedown.md). Production retention windows, existing exported-copy takedowns, and legal review remain follow-up items. The formal agent designation is not a completion requirement for this issue. Before relying on one-click unsubscribe in production, verify that delivered mail has DKIM signatures covering its unsubscribe headers and check infrastructure logs for token-bearing URLs; see [log redaction](../../ops/runbooks/log-redaction.md).

## Goal
Address privacy, legal compliance, and email-preference gaps across the website, Core API, and transactional emails.

---

## Detailed Plan

### 1. Self-Host Fonts (No Google Fonts IP Leakage)
- **Problem:** Loading `Inter` / `Inconsolata` from `fonts.googleapis.com` sends user IP addresses to Google on every page load.
- **Plan:**
  - Switch `website/src/app/layout.tsx` from `next/font/google` (or `<link>` tags) to `next/font/local` (or `@fontsource/inter` + `@fontsource/inconsolata` bundled into `website/`).
  - Verify no runtime requests go to `fonts.googleapis.com` or `fonts.gstatic.com` in browser DevTools / CSP.

### 2. Minimum Age & Children's Privacy (COPPA / GDPR-K)
- **Problem:** Terms & Privacy Policy should explicitly state minimum age requirements and children's privacy handling.
- **Plan:**
  - State in `/legal/terms` and `/legal/privacy` that users must be at least 13 years old (or the applicable minimum age in their jurisdiction) to use the service, and that accounts found to belong to underage users will be removed (no separate DOB/age input at sign-up, matching GitHub's approach).

### 3. Copyright / DMCA Agent & Uploaded Photo Policy
- **Problem:** Users can upload photos/assets (avatars, org logos, notebook images, donor/project/event photos) without a designated DMCA/copyright agent or takedown workflow.
- **Plan:**
  - Publish `accounts@msoevex.com` as the copyright contact. Formal DMCA agent designation and its required registration details are deferred by operator decision; do not describe this contact as a registered agent.
  - State users' responsibility for upload rights in the Terms; no repeated upload notice is required in the interface.
  - Add an admin/operator takedown workflow (delete/disable offending asset IDs in GCS + Firestore and log the action).

### 4. Auto-Renewal Disclosure Note (Developer Docs)
- **Plan:**
  - Add a clear note in developer docs (`docs/`) stating that if paid subscriptions are introduced in the future, auto-renewal terms, billing cadence, and cancellation instructions must be disclosed upfront before checkout (and in confirmation/renewal emails). Do **not** add this to `/legal/terms` until subscriptions actually exist.

### 5. Unsubscribe / Email Preferences Link & Account Settings UI
- **Problem:** Transactional/notification emails lack an unsubscribe / preferences link, and users have no UI to manage email preferences.
- **Plan:**
  - **Backend (`services/core`):**
    - Store preferences by hashed normalized email address for `orgInvites` and `commentMentions`; security/verification/2FA emails remain mandatory. See [schema](../../reference/schema.md).
    - Add `GET /user/me/email-preferences` and `PATCH /user/me/email-preferences`, plus opaque unsubscribe links that work without logging in.
    - Update `services/core/src/notifications/templates.ts` to include an **Unsubscribe / Email preferences** footer link on non-essential emails.
  - **Frontend (`website`):**
    - Add an **Email Preferences** section in `website/src/app/(app)/account/preferences/page.tsx` (or account settings) with toggles for each optional email category.
    - Add a `/unsubscribe` page handling the opaque token link and confirming the updated preference.

### 6. Legal & Privacy Audit Checklist (Verify Existing Coverage)
- **Plan:** Double-check `/legal/privacy` and `/legal/terms` to confirm all of the following are already covered:
  - **GDPR / CCPA data rights & subprocessors:** Account/data export & permanent deletion, plus subprocessor list (GCP / Firestore / GCS, Gemini AI, email provider).
  - **AI / LLM data disclosure:** Explicit note that AI Judge submissions are sent to Gemini and how/whether data is retained.
  - **User content license:** Limited license in `/legal/terms` to host, display, compile (XeLaTeX), and process (AI Judge) user content.
  - **Data retention & breach notification:** Retention windows for server/admin logs, trashed items, and backups, plus breach notification process.
  - **Cookies & local storage:** Disclosure of strictly necessary Better Auth session cookies and `localStorage` preferences.

---

## Acceptance Criteria
- [ ] Confirm in browser network tools that no runtime requests go to `fonts.googleapis.com` / `fonts.gstatic.com`. The source uses bundled local fonts and contains no references to those hosts, but a browser network check has not been recorded.
- [x] The Terms and Privacy Policy explicitly state the 13+ minimum age requirement and children's privacy policy.
- [x] Copyright contact and takedown policy published in legal docs; asset takedown supported. Formal DMCA agent designation is deferred by operator decision.
- [x] Auto-renewal disclosure requirement documented for future subscriptions in [NFR-compliance](../../specs/quality/NFR-compliance.md).
- [x] Invitation and comment-mention emails include an unsubscribe/preferences link, and users can manage those categories in account settings.
