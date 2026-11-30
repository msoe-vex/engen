# Future Phases

## Phase: Dedicated Import / Export & Backup Service (`services/backup`)
- **Goal:** Keep `services/compile` focused solely on XeLaTeX/PDF compilation and move large async ZIP imports/exports and 3rd-party backups (GitHub, S3, GCS) into a lightweight `services/backup` worker.
- **Why separate from `services/compile`:**
  1. **Lightweight image:** Node/TS only (~150 MB) without TeX Live, giving fast cold starts and `$0/mo` idle cost (`min_instance_count = 0`).
  2. **Security isolation:** Keeps 3rd-party backup credentials (GitHub tokens, S3 keys) out of the `xelatex` execution container.
- **Implementation:**
  1. Add `services/backup` as a Pub/Sub-triggered Cloud Run worker reusing the same pattern as `compile` and `judge` (Pub/Sub job + `core` `/internal/*` snapshot/storage endpoints).
  2. Define a `BackupTargetPort` supporting:
     - Async server-side ZIP export/import via GCS signed URLs.
     - GitHub repository push / sync.
     - S3-compatible bucket sync.
  3. Keep client-side `zipV5.ts` for small/immediate local backups until async server-side jobs are needed.

---

## Phase: Frontend Optimization & Mutation UX Audit
- **Goal:** Eliminate full-page reloads, stale `defaultValue` inputs, and `onBlur`-only mutations across all `website/src/app/(app)/` pages.
- **Immediate bugs to fix:**
  - **Org People page (`website/src/app/(app)/org/[orgId]/people/page.tsx`):**
    - Uncontrolled `defaultValue` on member `Display name` / `Title` inputs keeps showing the old value after saving and only triggers on `onBlur`, followed by a full `refresh()`.
    - Replace inline `onBlur` text inputs with controlled state + explicit **Save** button or an **Edit member** modal, and update local state optimistically / from the `PATCH` response instead of reloading the whole page.
    - Role changes and status toggles should update the member row in-place from the API response without triggering a full-page reload.
- **Repo-wide frontend audit:**
  1. Audit all pages under `website/src/app/(app)/` and `website/src/components/{shell,org,notebook,judge}/` for:
     - Uncontrolled `defaultValue` inputs that go stale after mutations.
     - `onBlur`-only saves where an explicit **Save** button or modal is clearer and less error-prone.
     - Unnecessary full-list/full-page `refresh()` calls after single-item `PATCH` / `POST` / `DELETE` mutations — prefer updating state in-place from the mutation response.
  2. Standardize loading/saving indicators per row/modal so mutations feel instant and don't flash skeletons.

---

## Phase: Remove Entry Content Search (Metadata-Only Filtering)
- **Goal:** Remove full-content search from the notebook entry list/search UI so searching never triggers extra storage/Firestore reads for entry bodies.
- **Scope:**
  - Keep filtering scoped to already-loaded entry metadata (`title`, `authors`, `phase`, `date`).
  - Remove any code paths that fetch/scan full entry TipTap JSON documents for search.
- **Docs:** Record this as a feature decision in `docs/` (why content search was removed to avoid N+1 storage reads, and that full-text search would require a dedicated index/endpoint in the future).


---

## Phase: Consolidate Metadata Edits, Deletes, and Cascade Helpers
- **Goal:** Centralize and harden metadata mutations and cascading deletes in `services/core` so related records never go stale or become orphaned.
- **Scope:**
  - Audit all delete and metadata-update paths (users, orgs, org members, notebooks, entries, folders, teams, invites) and extract shared helpers for common operations.
  - Ensure cascading deletes/updates propagate cleanly across denormalized records (e.g., deleting a user cleans up all org memberships/alumni records, `users/{uid}/orgMemberships/*`, and related references; deleting/renaming an org or notebook updates all membership/summary indexes).
  - Add unit/route tests covering cascade behavior and edge cases.
  - **Invite acceptance idempotency:** Ensure accepting an invite to an org where the user is already a member/owner never demotes their role or overwrites/resets existing membership fields (`uid`, `title`, `imageAssetId`, `status`, `joinedAt`, etc.).
  - **Secondary email uniqueness:** Prevent adding a secondary email if an account with that email already exists (primary or verified secondary on another user).

---

## Phase: Revisit Notebook & Org RBAC
- **Goal:** Review and tighten permissions across orgs and notebooks so roles and capabilities are clear and intentional.
- **Open design questions to decide:**
  - **Notebook creation & settings:** Should only org owners/admins be able to create notebooks and edit notebook settings, or can regular org members create notebooks?
  - **Per-notebook roles:** Should each notebook have its own `admin` / `member` (and/or `viewer`) levels, rather than relying only on org-level roles + access lists?
  - **Fine-grained capabilities:** Should running **Judge** and **Compile** (or publishing/sharing) require specific roles or permissions (e.g. notebook admin vs. any notebook member)?
  - **Docs & tests:** Document the final RBAC matrix in `docs/` and add unit/route tests for every role and boundary.

---

## Phase: Remove BusyTeX & Simplify `notebook/` Submodule
- **Goal:** Clean up the codebase and slim down `website` by removing the untested in-browser BusyTeX compile fallback (`texlyre-busytex`, `website/public/busytex/*`, `busytex.ts`, `compileCloudNotebook.ts`, and `runBusyTexEscape()` in `CloudNotebookCompiler.tsx`).
- **Submodule cleanup:** Revisit the `notebook/` LaTeX template submodule to see what can be simplified or removed now that compilation is handled by `services/compile`.

---

## Phase: Bug Fixes
- **Demote platform admin:** Demoting a platform admin (`service_admin` → regular user) currently doesn't work — investigate and fix both the backend route and `/admin` UI, and add a test case.
- **Mobile notebook page view:** The notebook page view is currently broken on mobile — audit layout, editor toolbar, side rail, and entry viewports on narrow screens and fix responsive behavior.

---

## Phase: Mobile & Narrow-Screen Optimization
- **Goal:** Make all pages and components usable on mobile and narrow viewports without cramped layouts or unreadable truncation.
- **Scope:**
  - Ensure containers, toolbars, tables, and sidebars scroll horizontally/vertically where needed instead of squeezing sibling content.
  - Fix aggressive text truncation (`truncate` / `min-w-0` issues) where labels/titles get cut off after a few characters (e.g. `AB...`).
  - Audit all `website/src/app/(app)/` and `website/src/app/(public)/` pages at mobile breakpoints (`375px`–`640px`).
