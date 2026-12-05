# Codex design locks for #71 / #73 (docs-only)

Short pointer for operators and implementers. Full detail lives in the planning issue files.

| Issue | Planning file | Lock summary |
| --- | --- | --- |
| [#73](https://github.com/msoe-vex/engen/issues/73) | [73-validate-core-api-requests-with-fastify-schemas.md](../planning/issues/73-validate-core-api-requests-with-fastify-schemas.md) | Empty vs optional vs required body only when meaningful; no habit dual-forms during Fastify schema migration |
| [#71](https://github.com/msoe-vex/engen/issues/71) | [71-privacy-compliance-email-preferences.md](../planning/issues/71-privacy-compliance-email-preferences.md) | Signed+Base64 unsubscribe finding; opaque hashed-token redesign; GET non-mutating / POST change; RFC 8058; redact URL tokens; FERPA-minded compliance target |

**Compliance one-liner:** FERPA-minded privacy hygiene + accurate ToS/Privacy claims; defer formal DPA / full GDPR / certified COPPA unless later locked (#48).

Survey note: unsubscribe implementation currently lives on `feat/p3-remaining-issues` (`emailPreferences.ts`); `main` still redacts only auth/cookie headers.
