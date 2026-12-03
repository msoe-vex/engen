# #37 — Frontend optimization & layout standardization

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/37
- **Priority:** P3
- **Status:** Open

## Goal
Eliminate full-page reloads on single-item mutations, fix stale `defaultValue` / `onBlur`-only inputs, standardize component dimensions across tabs, replace generic icons/spinners with real asset previews and gradient pulse loaders, and update `website/DESIGN.MD`.

---

## Detailed Plan

### 1. Mutation UX & In-Place State Updates (No Full-Page Reloads)
- **Org People page (`website/src/app/(app)/org/[orgId]/people/page.tsx`):**
  - Replace uncontrolled `defaultValue` + `onBlur` inputs (`Display name`, `Title`) with controlled state + explicit **Save** button or **Edit Member** modal.
  - Update the member row in local state directly from the `PATCH /org/:orgId/members/:uid` response instead of calling full-page `refresh()`.
  - Role changes and `active`/`alumni` status toggles should also update the row in-place.
- **Repo-wide mutation audit (`website/src/app/(app)/` & `website/src/components/`):**
  - Audit all `PATCH` / `POST` / `DELETE` handlers for unnecessary full-list `refresh()` calls and uncontrolled `defaultValue` inputs that go stale after saving.
  - Add per-row / per-modal saving states so mutations feel instant without flashing full-page skeletons.

### 2. Layout Standardization & Placeholders
- **Constant tab dimensions:** Ensure tab panels (`Summary`, `Users`, `Organizations`, `Traffic & Latency`, `Logs` in `/admin`, plus org/notebook tabs) keep consistent container widths/heights regardless of content.
- **Remove specific placeholders:** Replace hardcoded examples like `"Raider Robotics..."` (org name) and `"Macbook..."` (passkey name) with generic, neutral placeholders.

### 3. Asset Loading & Real Image Previews
- **Gradient pulse loaders:** Replace spinner-based image loading states with smooth gradient pulse skeletons (`animate-pulse`) while storage assets are fetching.
- **Real image assets in lists:** Display actual notebook and organization image assets in list/card views instead of generic fallback icons when `logoAssetId` / `imageAssetId` is present.

### 4. Design Doc Sync
- **Update `website/DESIGN.MD`:** Sync typography (`Inter` + `Inconsolata`), color tokens (`globals.css`), and current layout/sidebar patterns.

---

## Acceptance Criteria
- [x] Editing member name, title, role, or status in `people/page.tsx` updates in-place with no stale input values and no full-page reload.
- [x] All other `(app)` pages audited for `onBlur`-only `defaultValue` inputs and unnecessary `refresh()` calls (`settings/page.tsx` and `people/page.tsx` updated in-place).
- [x] Tabbed views maintain consistent width/height across tabs (`min-w-0` on `/admin` container).
- [x] Specific placeholders (`"Raider Robotics..."`, `"Macbook..."`) removed.
- [ ] Storage image assets show gradient pulse loaders while loading and render real org/notebook images in lists.
- [x] `website/DESIGN.MD` updated to match current tokens.

---

## Audit Findings (2026-12-02)
- **`defaultValue` + `onBlur` mutations:** Only `website/src/app/(app)/org/[orgId]/people/page.tsx` (lines 428, 446, 542, 558 — active & alumni `Display name` and `Title` inputs) uses uncontrolled `defaultValue` + `onBlur` + `refresh()`.
- **Specific placeholders:** `website/src/app/(app)/account/security/page.tsx:803` has `placeholder="MacBook Touch ID"` (replace with a generic placeholder).
- **Full-list `refresh()` after single-item mutations:** `people/page.tsx`, `notebook/[notebookId]/members/page.tsx`, `notebook/[notebookId]/trash/page.tsx`, `notebook/[notebookId]/setup/page.tsx`, `org/[orgId]/settings/page.tsx`, `org/[orgId]/page.tsx`, and `admin/page.tsx` all call `refresh()` after single-item mutations instead of patching local state in-place.
