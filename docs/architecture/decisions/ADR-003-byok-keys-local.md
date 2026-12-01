# ADR-003: BYOK keys stay local

Status: accepted  
Date: 2026-10 (revised 2026-11-30 — #41 prefs consolidation)

## Context

GenAI (titles, captions, notebook Judge) needs provider API keys for BYOK users. Storing keys in Firestore would expand blast radius and compliance burden. Non-secret preferences need a single sync path across browsers.

## Decision

- **Never** persist GenAI/BYOK API keys in Firestore or other server preference documents
- Keys live in **browser localStorage** only (not IndexedDB) and may be sent only in **ephemeral request bodies** to Agents/GenAI routes
- `PATCH /users/me` preferences store non-secret fields only: theme, defaultAuthors, genai.{enabled,provider,models,baseUrls}, lastOrgId, explorerSort
- Sole hydrate/sync bridge: `website/src/lib/workspace/userPreferences.ts` — `collectLocalPreferences` / `applyServerPreferences` / `schedulePreferencesSync` / `hydratePreferencesFromServer`
- Server wins for declared non-secret fields on hydrate; local cache is UX. Break/reset of legacy keys is OK (#41).

## Consequences

- Account hydrate restores theme/authors/provider without keys; user re-enters keys per browser if needed
- Privacy NFR: [NFR-privacy](../../specs/quality/NFR-privacy.md)
- Feature: [FR-account](../../specs/features/FR-account.md), [FR-genai-judge](../../specs/features/FR-genai-judge.md)

## Alternatives considered

- Encrypt keys at rest in Firestore — deferred (KMS + threat model not justified yet)
- Org-managed secrets vault — future, not BYOK browser keys
- IndexedDB for prefs — rejected; codebase uses localStorage; do not invent a third store
