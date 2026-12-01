# Tenancy & ACL

Related: [FR-orgs](../specs/features/FR-orgs.md), [FR-notebooks](../specs/features/FR-notebooks.md), [NFR-security](../specs/quality/NFR-security.md), [#46](https://github.com/msoe-vex/engen/issues/46) (closed — matrix locked here).

## Hierarchy

```
users/{uid}
organizations/{orgId}
  members/{uid}          ← org ACL (owner | admin | member)
  teams/{teamId}
    members/{uid}        ← ACL groups
  notebooks/{notebookId}
    access               ← who may open (mode + teamIds/userIds)
    contributorUids[]    ← credits (not ACL)
    members/{memberId}   ← legacy credits roster (not ACL)
    entries|assets|rubrics|judgments
invites/{inviteId}       ← top-level, points at orgId
```

## Notebook access modes

| Mode | Who can open |
| --- | --- |
| Org-open (default) | Any org member |
| Restricted | Explicit user uids and/or org team ids on notebook `access` |

Core `canAccessNotebook` gates list/get. Org **owners/admins always** bypass restricted mode. There are **no** per-notebook `owner`/`admin`/`member` roles (#46).

## Distinction

| Concept | Purpose |
| --- | --- |
| Org **members** / **teams** | Application ACL |
| Notebook `access` | Who may open a notebook |
| Notebook **contributors** (`contributorUids` / legacy members roster) | Printed credits / branding — **not** ACL |

## Role hierarchy & ownership
- `owner`: full control over organization, members, teams, invites, notebooks, and org settings. Can appoint or demote other owners. The last remaining owner cannot be demoted or removed.
- `admin`: can manage members (up to admin), invites (up to admin), teams, notebooks, and org settings. Cannot demote or remove owners.
- `member`: baseline access to org notebooks according to notebook ACL; may edit entries/folders; may enqueue Compile/Judge (rate-limited).

Membership is strictly stored in `org/{orgId}/member/{uid}.role` (no fallback zombie-owner logic).

**Alumni** (`members/{uid}.status` / `alumniAt`) is a **cosmetic People/public roster label only** (#61). It is **not** part of ACL/RBAC.

## Notebook permission matrix (#46)

| Action | Who |
| --- | --- |
| Create notebook | Org **admin+** |
| Settings / ACL / branding / phases / contributors list / publish | Org **admin+** (with notebook access) |
| Entry edits (auto-add to contributors) | Any accessor with write (not archived) |
| Folders | Any accessor with write |
| Compile / Judge enqueue | Any accessor with write; rate limit **member 1/5m**, **admin+ 1/m** (shared per uid) |
| Archive / delete notebook | Org **admin+** |

**Alumni** (`members/{uid}.status` / `alumniAt`) is a **cosmetic People/public roster label only** (#61). It is **not** part of ACL/RBAC — `requireOrgMember` / notebook access use `role` (+ notebook access mode / archive) only.

## Invites & Share codes

Create as org admin or owner → `expiresAt` (default 14d, configurable via `expiresInDays`) → shareable link or code.
- If `email` is specified during creation, acceptance requires the recipient's authenticated email to match and be verified (`emailVerified: true`).
- If `email` is omitted, any authenticated user can redeem the share code / invite link.
- Acceptance never demotes an existing member if their current role rank is higher than the invite's role.
