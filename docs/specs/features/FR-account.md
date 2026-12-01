# FR-account: Profile and Preferences

Status: current  
Related: [ADR-003](../../architecture/decisions/ADR-003-byok-keys-local.md), [schema](../../reference/schema.md)

## Summary

`/account` is a two-pane shell: **Profile** (identity defaults) and **Preferences** (theme, default authors, GenAI). Non-secrets sync via `PATCH /users/me`; API keys stay local (**localStorage**, not IndexedDB). Distinct from notebook **Settings** and from per-org People overrides.

## Actors and permissions

Signed-in user (own profile only). Org member name/photo overrides: self + org admin/owner on People.

## User-facing behavior

- Account menu: Profile, Preferences, Security, Sign out (Admin if `service_admin`)
- **Profile** — default display name + default photo (`PUT /user/me/avatar`); email / secondary emails. Changing defaults does **not** overwrite existing org member `displayName` / `imageAssetId`.
- **Preferences** (`/account/preferences`) — theme light/dark/system; default authors; GenAI enable, provider, model, base URL; API key **localStorage-only** (never synced). Hydrate/sync via `userPreferences.ts` ([ADR-003](../../architecture/decisions/ADR-003-byok-keys-local.md)).
- **Security** (`/account/security`) — password, 2FA, and passkeys (WebAuthn). Passkey registration works with platform authenticators and third-party Credential Managers (e.g. Bitwarden on Android Chrome); see [ADR-010](../../architecture/decisions/ADR-010-better-auth.md).
- New org memberships **persist** profile name (and copy profile avatar into an org asset when present). Thereafter profile and member identity are independent ([#42](https://github.com/msoe-vex/engen/issues/42)).

## Acceptance criteria

- [ ] Second browser session hydrates theme/authors/provider without re-entering keys
- [ ] Preferences payload never includes API keys
- [ ] Local keys still work for GenAI after hydrate
- [ ] No nested page header under AppChrome (chrome owns title)
- [x] Account default name/photo independent of org People overrides; invite accept does not wipe overrides

## Data and APIs

- `profile/{uid}` — `displayName`, `imageAssetId` (default avatar marker), `preferences`
- `PUT/GET/DELETE /user/me/avatar` — account default photo
- `PATCH /users/me` — `{ displayName?, imageAssetId?, preferences? }` (never clobbers org members)
- Org overrides: `PATCH /orgs/:orgId/members/:uid` — see [api-contracts](../../reference/api-contracts.md)

## Non-goals

- Cross-user preference admin; org-wide GenAI policy UI (future)
