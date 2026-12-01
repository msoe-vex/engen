# #33 — Consolidate metadata edits, deletes, and cascade helpers

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/33
- **Priority:** P1
- **Status:** Open

## Guiding Principle
Consolidate & Simplify — eliminate one-off metadata edits across `website` and `services/core` by routing through shared helpers and central managers.

## Scope
- **Cascading deletes:** Ensure deleting a user cleans up all org memberships/alumni records, `users/{uid}/orgMemberships/*`, and related references; deleting/renaming an org or notebook updates all summary/membership indexes.
- **Invite acceptance idempotency (`services/core/src/routes/orgs.ts`):** `POST /invites/:inviteId/accept` currently overwrites the entire `member` doc via `store().set(...)`, wiping `title`, `imageAssetId`, `status`, `alumniAt`, `public`, and custom `displayName`. Preserve all existing member fields when accepting an invite to an org you're already in.
- **Secondary email uniqueness:** Prevent adding a secondary email if an account with that email already exists (primary or verified secondary on another user).

## Acceptance Criteria
- [ ] Shared cascade/metadata helpers used across all delete & update routes.
- [ ] Invite acceptance preserves existing member fields and never demotes role.
- [ ] Secondary email uniqueness enforced with tests.
