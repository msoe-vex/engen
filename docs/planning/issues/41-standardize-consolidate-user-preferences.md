# #41 — Standardize & consolidate user preferences

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/41
- **Priority:** P1
- **Status:** Open
- **Implementation order:** 5 of 5 (last in P1 tranche)
- **Scope this tranche:** Full (not split)

## Guiding Principle
Consolidate & Simplify — one source of truth per preference; one hydrate/sync bridge; secrets never on the server (ADR-003).

## Scope
- Audit Firestore user prefs vs browser local storage; consolidate to a single SoT per setting; remove legacy settings.
- **Break and reset OK** — no migration of old/legacy keys; wiping and re-setting preferences is acceptable.
- Full scope in this tranche: chrome, settings, genai, account, hydrate/sync manager.
- Clarify store: surveyed code uses **localStorage** (not IndexedDB) for browser-side prefs + API keys; do not invent a third store. Fix issue/docs language to say localStorage unless deliberately migrating (migration not required; reset OK).

## Decisions (locked 2026-11-30)
- Prefs: **break and reset OK** (no migration of old keys).
- Ship **full #41** in this tranche (with full #42).
- Work on **`microservices`** directly; no feature branches.
- P1 sequence: **#35 → #34 → #33 → #42 → #41** — last to avoid account-page thrash with #42.

## Current state (survey)
| Store | What lives there |
| --- | --- |
| Firestore `profile` / user prefs via Core | `UserPreferences`: `theme`, `defaultAuthors`, `genai.{enabled,provider,models,baseUrls}`, `lastOrgId`, `explorerSort` (`packages/shared/src/types.ts`) |
| Browser **localStorage** | GenAI settings + **API keys** (`website/src/lib/genai/settings.ts`); default authors (`website/src/lib/notebook/metadata.ts` + legacy keys); onboarding; notebook side-rail width/collapse; theme hydrate |
| Sync layer | `website/src/lib/workspace/userPreferences.ts` — `collectLocalPreferences` / `applyServerPreferences` / `schedulePreferencesSync` / `hydratePreferencesFromServer` → `PATCH` via `cloudApi.patchMe` |
| Policy | ADR-003: BYOK keys **never** on server |

## Implementation notes
1. Fill an audit matrix (then delete unused keys): for each setting → owner store (server vs local-only), read path, write path, legacy keys.
2. Keep ADR-003: secrets local-only; non-secrets server-canonical with local cache for UX.
3. Collapse legacy author keys; make `userPreferences.ts` the sole hydrate/sync bridge.
4. Never sync API keys; server wins only for declared non-secret fields.
5. Docs: FR-account / ADR-003 language matches code (localStorage, not IndexedDB).
6. UI consumers: account preferences, `SettingsPage`, chrome — full consolidation in this PR tranche.

## Acceptance criteria
- [ ] Audit table of settings → single SoT each; legacy keys removed (reset OK, no migration required).
- [ ] Hydrate/sync never persists API keys; second browser restores non-secret prefs from server.
- [ ] FR-account / ADR-003 language matches code (localStorage vs any IDB claim).
- [ ] Tests for sync boundaries (secrets stay local; non-secrets round-trip); lint/typecheck/tests green.
