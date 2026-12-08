# NFR-privacy: Privacy & secrets

Status: current  
Related: [ADR-003](../../architecture/decisions/ADR-003-byok-keys-local.md), [FR-account](../features/FR-account.md), [NFR-compliance](./NFR-compliance.md)

## Requirement

- BYOK / GenAI API keys must not be stored in Firestore (or any server preference document).
- TipTap bodies, Yjs, images, PDFs stay in GCS—not Firestore docs.
- Judgments store summaries and rationales with entry id cites, not full entry bodies.

## Current implementation

`preferences` on `users/{uid}` omit keys; localStorage + ephemeral Agents request body for BYOK; GCS for blobs.

## Verification

- Inspect `PATCH /user/me` payloads and Firestore user docs after settings save — no `apiKey` fields
- Schema “must NOT go in Firestore” table — [schema](../../reference/schema.md)
- Fonts are bundled locally; a browser network check confirming no Google Fonts requests remains to be recorded.

## Canonical user agreements

- [Privacy Policy](../../legal/privacy-policy.md) (Live page: `/privacy`)
- [Terms of Service](../../legal/terms-of-service.md) (Live page: `/terms`)

## Gaps

- Formal DPA / retention policy docs for production tenants (see [NFR-compliance](./NFR-compliance.md))
