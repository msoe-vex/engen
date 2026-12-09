# FR-orgs: Organizations, people, invites, teams

Status: current  
Related: [tenancy-acl](../../architecture/tenancy-acl.md), [schema](../../reference/schema.md), [FR-org-public-page](./FR-org-public-page.md)

## Summary

Organizations are the tenancy root. Admins manage members, email invites (with expiry), and ACL **teams**. People UI splits **Active** vs **Alumni** as a **cosmetic label** only ([#61](https://github.com/msoe-vex/engen/issues/61)).

## Actors and permissions

Permissions are driven by **`role`** only (plus notebook access mode). Alumni status does **not** appear in this matrix.

| Role | Org CRUD | Members / invites | Teams | Notebook write |
| --- | --- | --- | --- | --- |
| owner | yes | yes (all roles, including owner management) | yes | ACL permitting |
| admin | yes (non-destructive) | yes (admin/member roles only) | yes | ACL permitting |
| member | no | no | no | ACL permitting |

## User-facing behavior

- `/` — list orgs; only service administrators can create organizations, and other users can accept an invite. Org rows and the organization header use the same actions for opening, People, settings, rename, leaving, and deletion when permitted. Leaving removes the caller's membership; the last owner must transfer ownership first.
- Home organization rows use the shared object-list layout and show the organization logo when available; missing or inaccessible logos fall back to an icon.
- Home groups organization creation and invite actions with the Organizations heading, distinct from recent notebooks.
- `/orgs/:orgId` — **dashboard**: notebooks + nav to People / Teams (management). Public marketing site is **`/o/:orgSlug`**, not this path — [FR-org-public-page](./FR-org-public-page.md)
- `/orgs/:orgId/public` — admin editor / preview for the public page (planned)
- `/orgs/:orgId/people` — members + invites; share code / invite link generator with role selection (member/admin, and owner if caller is owner), configurable expiration (7, 14, 30, 90 days), and optional email restriction; right-click / ⋯ menus provide member editing, status changes, removal, and invite actions. The member editor combines name, title, role, and photo controls as permissions allow; **Active** vs **Alumni** sections are labels only and alumni retain their `role` powers.
- Member and organization catalog editor forms can be submitted with Enter from a text field; Enter in a settings text field saves eligible changes.
- Organization settings place the owner-only delete action in General with a confirmation rather than a separate tab. Settings sections use consistent headings and restrained danger styling.
- `/orgs/:orgId/teams` — ACL groups; expand a team to search-add org people and remove via chips; right-click / ⋯ (show people, Rename, Delete)
- Invites / Share codes: generate an invite link / share code with `expiresAt`. If email is specified, accept enforces email match; if omitted, any authenticated user can join. Accepts preserve higher existing role ranks (owner/admin not demoted).
- Multiple owners: Orgs can have multiple owners. Only owners can promote, invite, or demote/remove owners. A last-owner guard prevents demoting or removing the sole remaining owner.
- Mark member as alumni (and reactivate) without deleting history — **cosmetic**; does not change ACL

## Acceptance criteria

- [x] Create org makes creator owner member
- [x] Multiple owners supported; last remaining owner cannot be removed or demoted
- [x] Share codes work without email restriction, or with email restriction if specified
- [x] Invite accept joins org; second accept fails; expired/revoked invite fails; existing higher roles are preserved
- [x] Invite `status` (`pending` \| `accepted` \| `revoked`); revoke soft-sets `revoked` instead of hard-delete
- [x] Team membership can grant notebook access in restricted mode
- [x] Alumni are listed separately from active members in People UI
- [x] Alumni status does **not** affect org/notebook ACL or RBAC (#61)

## Data and APIs

- `organizations/{orgId}`, `members/{uid}`, `teams/…`, `invites/{id}`
- Member field: `status: "active" | "alumni"` (and optional `alumniAt`) — display only
- Routes under `/orgs`, `/invites/:id/accept` — [api-contracts](../../reference/api-contracts.md)

## Non-goals

- Billing; multi-org SSO federation beyond Firebase
- Using “alumni” as a substitute for notebook **Contributors** credits ([FR-notebooks](./FR-notebooks.md))
- Using alumni as soft-revoke / read-only membership
