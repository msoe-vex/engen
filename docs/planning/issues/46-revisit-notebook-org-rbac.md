# #46 — Revisit Notebook & Org RBAC

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/46
- **Priority:** P2
- **Status:** Open — **permission matrix locked** (workshop); implementation in progress on `cursor/rbac-notebook-org-matrix-e986`.
- **Survey tip:** Core `rbac.ts`, notebook/org/exports/judge routes, `docs/architecture/tenancy-acl.md`.

## Details (original)

Decide notebook creation/settings permissions, per-notebook roles, Judge/Compile permissions, and verify private org details/assets stay private unless public page is enabled.

---

## Locked decisions (workshop)

| Decision | Lock |
| --- | --- |
| Per-notebook owner/admin/member roles | **Out** — org roles + notebook `access` only |
| Alumni | **Cosmetic only** (#61) — not ACL |
| Create notebook | **Admin+ only** |
| Edit notebook settings / contributors list | **Admin+ only** |
| Entry edits auto-add to `contributorUids` | **Yes** — members who change entries are still auto-added |
| Folders / entry content | Members with notebook access may still edit (not “Settings”) |
| Compile / Judge enqueue | Any user with notebook write access |
| Compile / Judge rate limit | Shared per-uid bucket: **member 1 / 5 min**, **admin+ 1 / min** (in-memory per Core instance) |
| Delete / archive notebook | Admin+ (unchanged) |

### Locked permission matrix

| Action | Gate |
| --- | --- |
| Create notebook `POST …/notebooks` | `requireOrgMember(..., "admin")` |
| PATCH notebook settings / ACL / branding / phases / `contributorUids` / public share | Notebook access **and** org admin+ |
| Legacy `…/members` contributor mutators | Notebook access **and** org admin+ |
| Entry create/patch/delete, folders | Notebook write access (auto-add contributor on entry change) |
| Compile / Judge / rubric normalize | Notebook write access + rate limit above |
| Delete notebook | Org admin+ |
| Archive / unarchive | Org admin+ |

---

## How roles are stored (reference)

| Layer | Path / field | Meaning |
| --- | --- | --- |
| Org ACL | `org/{orgId}/member/{uid}.role` | `owner` \| `admin` \| `member` — **only RBAC ladder** |
| Alumni | same doc `status` / `alumniAt` | Cosmetic People label (#61) |
| Credits title | same doc `title` | Display (“Captain”) — not ACL |
| Teams | `team/{id}/member/{uid}` | Membership only |
| Notebook open | notebook `access: { mode, teamIds[], userIds[] }` | Allowlists — **no per-user notebook role** |
| Notebook contributors | `contributorUids[]` (+ legacy `notebook/…/member.role` free-text) | Credits — **not** ACL |

---

## Remaining / follow-ups

- [x] Unit tests for admin+ helper + compile/judge rate limits
- [ ] Broader route contract tests (optional follow-up)
- [ ] Public vs private isolation matrix tests (still open from audit)
- [x] UI: hide Create notebook for plain members (`canManage`); Settings/Share already admin-gated
- [x] Docs updated (tenancy-acl, FR-notebooks, api-contracts, checklist)

---

## Acceptance

- [x] Product permission matrix locked (create, settings, compile/judge, alumni, per-notebook roles **out**)
- [x] Per-notebook roles explicitly **out**
- [x] Code + unit tests match matrix (route contract depth optional)
- [x] Docs (`tenancy-acl`, FR-notebooks, api-contracts, checklist) updated
- [x] Alumni remains cosmetic-only (#61)
