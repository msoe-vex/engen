# #33 — Consolidate metadata edits, deletes, and cascade helpers

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/33
- **Priority:** P1
- **Status:** Open
- **Implementation order:** 3 of 5 (after #35, #34; before #42)

## Guiding Principle
Consolidate & Simplify — eliminate one-off metadata edits across `website` and `services/core` by routing through shared helpers and central managers.

## Scope
- **Cascading deletes:** Ensure deleting a user cleans up all org memberships/alumni records, `users/{uid}/orgMemberships/*`, and related references; deleting/renaming an org or notebook updates all summary/membership indexes.
- **Invite acceptance idempotency (`services/core/src/routes/orgs.ts`):** `POST /invites/:inviteId/accept` currently overwrites the entire `member` doc via `store().set(...)`, wiping `title`, `imageAssetId`, `status`, `alumniAt`, `public`, and custom `displayName`. Preserve all existing member fields when accepting an invite to an org you're already in; never demote role.
- **Secondary email uniqueness:** Prevent adding a secondary email if an account with that email already exists (primary or verified secondary on another user).
- Core remains write authority; website stays thin UI.

## Decisions (locked 2026-11-30)
- Work on **`microservices`** directly; no feature branches.
- P1 sequence: **#35 → #34 → #33 → #42 → #41** — this issue lands before #42 so invite-merge / member field semantics are correct first.
- Profile vs org member identity model is owned by **#42**; invite accept here must **merge** existing members and must not wipe overrides (aligns with #42).

## Implementation notes

### Partial helpers already exist
In `services/core/src/routes/orgHelpers.ts`: `deleteCollectionDocs`, `safeDeletePath`, `safeDeleteObject`, `purgeNotebookStorage`.

### Known gaps / one-offs
| Area | Today | Gap |
| --- | --- | --- |
| Invite accept | `POST /invites/:inviteId/accept` in `orgs.ts` | Full `set` replace wipes member fields; role demotion guarded, field wipe is not. |
| Admin user delete | `DELETE /admin/users/:uid` in `admin.ts` | Deletes `profile` + `user` only; no org members, `orgMemberships`, teams, invites, contributors. Dev-gated. |
| Website BA delete | `website/.../api/admin/users/[uid]/route.ts` | Better Auth `deleteUser` — separate from Core cascade; document/coordinate order. |
| Remove org member | `DELETE /org/:orgId/members/:uid` | Does not delete reverse `orgMembership` under the user. |
| Delete org | `DELETE /org/:orgId` | Does not clear each user’s `orgMemberships/{orgId}`. |
| Rename org / slug | `PATCH /org/:orgId` | Does not refresh denormalized name/slug/role on `orgMembership` summaries. |
| Secondary email | `POST /user/me/secondary-emails` | No cross-user uniqueness vs other profiles’ primary/verified secondary. |

### Centralize under Core (extend `orgHelpers.ts` or `metadata/` / `cascades/`)
1. `upsertOrgMember(orgId, uid, patch, { mode: "merge" | "create" })` — never full-replace existing members without merge.
2. `syncOrgMembershipIndex(uid, orgId, summary)` — reverse index in lockstep with member create/update/delete/role change.
3. `cascadeDeleteUser(uid)` — memberships, reverse indexes, team memberships, contributor scrub where feasible, invites, then profile; coordinate Better Auth delete sequence and document it.
4. `cascadeDeleteOrg` / rename hooks — after org delete or name/slug change, update or remove all `orgMembership` summaries.
5. Invite accept: if member exists → merge role (no demotion) + refresh email/index only; preserve `title`, `imageAssetId`, `status`, `alumniAt`, `public`, custom `displayName`. If new → create defaults once (see #42 for name/image defaults).
6. Secondary emails: reject if email matches another user’s primary or verified secondary (prefer email→uid uniqueness index if scans are unacceptable).

### Docs when implementing
`docs/reference/schema.md`, `docs/reference/api-contracts.md` — cascade invariants; invite accept semantics; uniqueness.

## Acceptance criteria
- [ ] Shared cascade/metadata helpers used by delete/update routes (no divergent one-off deletes for memberships).
- [ ] Re-accepting an invite preserves `title`, `imageAssetId`, `status`, `alumniAt`, `public`, custom `displayName`; never demotes role.
- [ ] User delete (dev/admin path) clears org members + `orgMemberships` (+ agreed related refs); sequence with Better Auth documented.
- [ ] Org delete / member remove clears reverse indexes; org rename/slug refreshes membership summaries.
- [ ] Secondary email uniqueness enforced with tests (conflict when email is another account’s primary or verified secondary).
- [ ] Tests for invite re-accept, member remove, org rename, user delete, secondary conflict; lint/typecheck/tests green.
