# #42 — User profile vs org member identity (names & images)

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/42
- **Priority:** P1
- **Status:** Open
- **Implementation order:** 4 of 5 (after #33; before #41)
- **Scope this tranche:** Full (not split)

## Guiding Principle
Consolidate & Simplify — one clear identity model: account profile defaults vs independent per-org member name/image; shared resolution helper; Core as write authority.

## Scope
- Separate **profile** vs **org member** name and image fields.
- Profile is the **default** for new/empty org membership (persist defaults on create preferred).
- After create, profile and member are **independent** — editable by the member and by org admin/owner.
- Full scope in this P1 tranche (account UI, People UI, resolution in People / credits / public roster, schema + API docs, tests).

## Decisions (locked 2026-11-30)
- Profile vs org member: **separate** name/image fields; profile defaults on create; then **independent**.
- Who edits member identity: the member themself **+** org admin/owner.
- Prefer **persist profile defaults onto the member doc on create** so admin edits are explicit (vs leave unset and fall back at read time — pick one consistent rule; prefer persist-on-create).
- After create: profile edits do **not** overwrite org member; member edits do **not** change profile.
- Invite accept must not wipe overrides — depends on #33 merge-on-accept.
- Ship **full #42** in this tranche (with full #41).
- Work on **`microservices`** directly; no feature branches.
- P1 sequence: **#35 → #34 → #33 → #42 → #41**.

## Product model (locked)
| Identity | Fields | Who edits |
| --- | --- | --- |
| Account profile | Canonical user name + image (account settings). Add first-class default profile image on `UserProfile` if missing today (org avatars are org-scoped assets). | Self via `/account` + `PATCH /user/me` |
| Org member | Own `displayName` / `imageAssetId` (or equivalent) on `org/{orgId}/member/{uid}` | Self (non-role fields) + org admin/owner via `PATCH /org/:orgId/members/:uid` |

Resolution helper (shared): `displayName = member.displayName ?? profile.displayName`; `image = member.imageAssetId ?? profileDefaultImage` — only needed if unset-fallback is chosen; if defaults are always persisted on create, reads can use member fields directly with a documented fallback for legacy rows.

Credits / People / public roster should use the same helper (notebook contributors resolve display from org member row today — keep that, with correct fields).

## Implementation notes
1. Schema: ensure profile has name + image; member has independent name/image; document in `docs/reference/schema.md`.
2. Writes: account defaults never clobber existing org overrides; invite accept (#33) merge preserves overrides; first membership copies profile defaults into member fields.
3. UI: account page for defaults; People page for overrides (self/admin) — avoid duplicate confusing editors.
4. If profile images are new (user-scoped vs org-scoped asset), define upload path in this issue (full scope).
5. API contracts: member/profile PATCH behavior; resolution rules.
6. Tests: override precedence; account edit does not wipe overrides; invite accept does not wipe overrides; admin can edit member identity.

## Acceptance criteria
- [ ] Default profile name/(image) with independent per-org overrides; resolution helper (or persisted defaults + legacy fallback) used in People / credits / public roster.
- [ ] Account edit does not wipe org overrides; invite accept does not wipe overrides.
- [ ] Member identity editable by user + org admin/owner; schema + API docs describe the model.
- [ ] Tests for override precedence and invite/account non-clobber; lint/typecheck/tests green.
