# FR-notebooks: Notebooks, Settings, Contributors, access

Status: partial (PDF share link: done — [FR-public-notebook](./FR-public-notebook.md))  
Related: [FR-orgs](./FR-orgs.md), [FR-public-notebook](./FR-public-notebook.md), [tenancy-acl](../../architecture/tenancy-acl.md)

## Summary

Notebooks live under an org. **Settings** controls branding, phases, logo, and access mode. A **Share** dialog presents the same ACL (org-open vs restricted people/teams) in a share-sheet shape. **Contributors** is a credits list (distinct from org ACL People).

**Shipped:** [PDF share links](./FR-public-notebook.md) (`/o/:orgSlug/n/:key`) for outsiders (judges, mentors) without org membership — Compile manages named versions and explicit share links.

## Actors and permissions

- Org members with notebook access (open org mode or restricted allowlist / teams)
- Create notebook / Settings / Contributors list: **org admin+** only (#46). Members who edit entries are still **auto-added** to `contributorUids`.
- Compile / Judge: any notebook writer; rate-limited (member 1/5m, admin+ 1/m). Rate-limit notices say when to try again.

## User-facing behavior

- `/orgs/:orgId` — notebook list, creation with immediate permission configuration (Entire organization vs Restricted), and delete; home and organization notebook rows expose the same actions through right-click / ⋯ as the notebook header, including export and archive.
- Shared object-action builders supply the same menu items to overflow and right-click menus across organizations, notebooks, entries, contributors, rubrics, grades, publications, and Trash. Surfaces may omit unavailable or redundant actions; the open notebook header includes ZIP import. See [FR-trash](./FR-trash.md) for recoverable actions and Undo.
- Home and organization notebook lists use a shared row that wraps long names and shows the notebook logo when available, falling back to an icon when the image cannot be loaded.
- A fresh interactive walkthrough of every menu surface has not been recorded.
- Quick **Share…** option in notebook options menus (org dashboard and home recent notebooks) allows modifying ACL directly without opening the notebook or going to Settings
- `/…/setup` — **Settings**: name, title, subtitle, logo upload → `logoAssetId`, phases CRUD (compact rows; icon button opens glyph grid + color presets), access (alias `/settings`); share-link Off / Anyone with the link (PDF binding on Compile). General settings also contain archive/unarchive and delete controls for authorized administrators, with confirmations. Enter in a settings text field saves eligible changes.
- Saved phases move immediately to Trash with Undo; save pending settings changes first. Entries referencing a trashed or permanently deleted phase are invalid until the phase is restored or their phase is changed. The starter set adds phases to the current list.
- Notebook chrome **Share** dialog: entire org vs restricted; search/add org people and teams
- Notebook header actions use the shared notebook menu, including settings, rename, archive or unarchive, ZIP export, permitted ZIP import, and delete. Import is offered where the file picker is available; redundant Open is omitted in the open notebook header.
- Saved publication menus offer rename, Trash, and a shortcut to create a share link for that version. Leaving an unchanged label does not save it; ordinary label changes do not show a success notification.
- `/…/members` — **Contributors**: ordered org member uids (`notebook.contributorUids`); display name / title / photo resolve from org People (`resolveMemberIdentity`, with profile fallback for legacy unset rows); picker is org members only. Contributor menus offer removal from the credits list and a link to organization People for editing.
- Section nav uses a **slim strip** on ≥ `md`; on phones, the bottom bar shows Entries, Calendar, Compile, and Judge, with Contributors, Trash, and Settings in **More**. The current section is indicated even when it is in More. See [NFR-responsive](../quality/NFR-responsive.md). Notebook home shows recent entries (phase glyph + color); section shortcuts live in the strip/tabs only. Phone entry view: horizontally scrolling format toolbar, overlay entry-list drawer, overlay comments panel; no horizontal page scroll at ~375px.
- **Archiving & Read-Only**: Admins/owners can archive a notebook from Settings or the org notebook menu. When archived:
  - An amber banner appears in the shell header and breadcrumbs.
  - All mutations (creating/editing/reordering/deleting entries, folders, contributors, assets, rubrics, past grades, running judge or compile jobs) are blocked backend-wide (403) and disabled in UI.
  - Calendar drag & drop and mutating context actions are disabled.
  - Viewing, metadata explorer filtering, export (ZIP), existing compiled PDF download, and browsing grades/rubrics remain fully accessible.
  - Admins/owners can unarchive at any time to restore write access.

## Acceptance criteria

- [ ] Delete notebook cascades entries, assets, rubrics, judgments, GCS blobs
- [ ] Restricted access hides notebook from unauthorized org members
- [ ] Logo and phases persist and round-trip in ZIP where supported
- [x] UI copy distinguishes Org people vs Notebook contributors (credits from members)
- [x] Share / Settings restricted ACL uses search + removable pills (not checkbox lists)
- [x] Notebook section destinations reachable via slim strip (desktop) or bottom tabs (phone)
- [x] Notebook archiving locks notebook into read-only mode, preserves export/compile, and supports unarchiving by admins/owners

## Data and APIs

- `NotebookSummary`: folders, phases, access, `logoAssetId`, `latestExportId`, `archivedAt`
- `POST /orgs/:orgId/notebooks/:notebookId/archive` and `.../unarchive`
- `notebooks/{id}/members/{memberId}` contributors roster
- Folder helpers: `POST|PATCH|DELETE …/folders`

## Non-goals

- Embedding org team UI as notebook “team” branding (legacy TeamEditor archived)
