# #46 — Revisit Notebook & Org RBAC

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/46
- **Priority:** P2
- **Status:** Open — **current RBAC documented + redesign process recorded**. **Do not ship new roles / permission model in this step.**
- **Branch policy:** Stay on `microservices` (locked).
- **Survey tip:** `microservices` @ `7e1ed39` (`services/core/src/rbac.ts`, notebook/org/public routes, `docs/architecture/tenancy-acl.md`).

## Details (original)

Decide notebook creation/settings permissions, per-notebook roles, Judge/Compile permissions, and verify private org details/assets stay private unless public page is enabled.

---

## Findings / Current state

### Org roles (implemented)

| Role | Rank | Practical powers today |
| --- | --- | --- |
| `owner` | 3 | Full org control; appoint/demote owners; last owner protected |
| `admin` | 2 | Members (≤ admin), invites, teams, org settings / public page, notebook archive paths, many asset ops |
| `member` | 1 | Baseline org membership; notebook access per notebook `access` mode |

Platform `service_admin` bypasses to owner-equivalent in `rbac.ts`.

Membership status: `active` \| `alumni` stored on `members/{uid}`. Docs/checklist claim alumni are read-only.

### Notebook ACL (implemented)

| Concept | Behavior |
| --- | --- |
| Access mode `org` (default) | Any org member with sufficient org membership may open |
| Access mode `restricted` | Explicit `userIds` and/or `teamIds`; **owners/admins always** bypass via `canAccessNotebook` |
| Notebook `members/*` roster | **Credits / branding only** — **not** ACL (`tenancy-acl.md`) |
| **Per-notebook roles** | **None** |

### Gate matrix (surveyed)

| Action | Gate today |
| --- | --- |
| Create notebook `POST /org/:orgId/notebooks` | `requireOrgMember(user, orgId)` — **any active-looking member** (see alumni bug) |
| List / get notebook | `canAccessNotebook` / `requireNotebookAccess` |
| Patch notebook settings / ACL | `requireNotebookAccess`; archive via patch also role-checks admin/owner |
| Archive / unarchive dedicated routes | Admin/owner (or service_admin) |
| Delete notebook | `requireOrgMember(..., "admin")` |
| Enqueue Compile / Judge | User routes use `requireNotebookAccess` — **no admin-only distinction** for enqueue |
| Org settings / public page | Admin+ |
| Public org page / public notebook PDF links | `publicPage.visibility` / share-link visibility on public routes |

### Critical finding — alumni enforcement gap

`requireOrgMember` accepts `opts.allowAlumni` and `requireNotebookAccess` passes `allowAlumni: opts?.write === false`, but **`requireOrgMember` never reads `membership.status`**. Alumni are therefore **not** blocked from writes by the central helper, despite:

- Checklist item: “Alumni write → 403 `alumni_readonly`”
- FR/schema language that alumni cannot mutate

This is shared with #47 and should be fixed in a later implementation step (likely before or as part of RBAC redesign).

### Private vs public isolation (survey snapshot)

- Authenticated org/notebook/asset routes go through org/notebook helpers.
- Public routes in `public.ts` gate on `org.publicPage?.visibility === "public"` and per-section flags; PDF share links use link visibility.
- **Systematic matrix + contract tests** still needed to prove private assets/org details never leak when public page is off (acceptance for later).

---

## Decisions (locked for this tranche)

1. **Document current RBAC + redesign process only** — **do not ship new roles** yet.
2. Per-notebook roles remain an **open product decision** for the redesign process below (default lean in plan: deepen org role + access mode unless product requires notebook roles).
3. Order: after #58 report; before #47/#48 audits consume the model.

---

## Redesign process (for later — not executing now)

Use this sequence when Andrew is ready to implement:

1. **Product decision workshop (short)** — lock a permission matrix for:
   - Who may **create** notebooks (any member vs admin+)
   - Who may edit **settings / ACL / branding / archive**
   - Whether **per-notebook roles** are **in** or **out** (recommend **out** unless a concrete coach/mentor workflow needs them)
   - Who may enqueue **Compile** and **Judge** (any notebook accessor vs admin+)
   - **Alumni**: read-only vs soft-remove; which routes
   - **Public isolation**: which org sections/assets appear only when public page / share link enabled
2. **Encode in one place** — extend `rbac.ts` helpers (fix alumni check; avoid scattered route ifs). Prefer consolidate & simplify.
3. **Tests** — contract tests for create/settings/judge/compile/alumni/public isolation (checklist smoke + automated).
4. **Docs** — update `tenancy-acl.md`, FR-orgs, FR-notebooks, FR-compile, FR-genai-judge, FR-org-public-page, api-contracts, schema if fields change.
5. **Only then** close #46 or split “implement matrix” follow-ups; feed locked matrix into #47 tenancy pass.

### Draft target matrix (proposal — **not locked**)

| Action | Proposed default |
| --- | --- |
| Create notebook | Admin+ **or** keep member (product call) |
| Settings / ACL / archive | Admin+ (or notebook “managers” if roles ever added) |
| Compile / Judge enqueue | Any user with notebook access (current) **or** admin+ for Judge |
| Alumni | Enforce read-only in `requireOrgMember` when `allowAlumni` false / write paths |
| Per-notebook roles | **Out** unless workshop finds a must-have |
| Public assets | Fail closed unless public page section or share link says otherwise |

---

## Recommended next steps

1. Run the redesign workshop and write the locked matrix into this file + `tenancy-acl.md`.
2. Fix alumni enforcement in `rbac.ts` (+ tests) even if the broader redesign waits — shared #47 finding.
3. Add isolation contract tests for public vs private assets.
4. Defer schema/UI for per-notebook roles unless explicitly locked **in**.

---

## Acceptance for later implementation

- [ ] Product permission matrix locked (create, settings, compile/judge, alumni, public isolation).
- [ ] Per-notebook roles explicitly **in** or **out**.
- [ ] Code + tests match matrix (including alumni + private asset/org detail isolation).
- [ ] `tenancy-acl` + FR docs + api-contracts updated.
- [ ] Checklist “alumni write → 403” actually holds.
