# #43 — Organization public details & image assets (Donors, Projects, Events)

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/43
- **Status:** Open
- **Depends on:** [#74](./74-direct-storage-uploads.md) (for consistent direct-to-storage asset uploads)

## Details
Revisit org public page attributes and add consistent image asset support (uploading, attaching, and displaying) for **Donors**, **Projects**, and **Events**.

## Acceptance Criteria
- Donors, Projects, and Events each support an optional image asset (`imageAssetId` / `assetId`) stored via the standard organization asset pipeline (#74).
- `OrgCatalogManager` (`website/src/components/org/OrgCatalogManager.tsx`) uses a single shared image-asset uploader/preview component across Donors, Projects, and Events.
- Organization public page attributes are reviewed and updated so public org details, Donors, Projects, and Events render attached image assets consistently with clean fallbacks when no image is set.
- Deleting or replacing an image asset on a catalog item behaves cleanly without leaving broken references.
- Tests cover Core schema/API validation for catalog image assets and UI rendering/upload flows.

## Implementation Plan

1. **Core Schema & API**
   - Add optional `imageAssetId` (validated as an org asset belonging to the same `orgId`) to Donor, Project, and Event schemas, storage/repository types, and public org details responses.
   - Ensure public org endpoints resolve or expose safe asset URLs/metadata for attached images.

2. **Shared Catalog Image Uploader & Display (`website/src/components/org/`)**
   - Create a reusable `OrgAssetImagePicker` (or similar shared component) that:
     - Uses the unified org asset upload flow from #74.
     - Shows upload progress, image preview, and replace/remove actions.
   - Integrate it into `OrgCatalogManager.tsx` for `donors`, `projects`, and `events` (and `website/src/app/(app)/org/[orgId]/settings/page.tsx` if public org details also use it).

3. **Org Public Page Attributes & Rendering**
   - Audit public org page attributes (`website/src/app/(app)/org/[orgId]/settings/page.tsx` public tab and public org view) for consistency.
   - Render Donor, Project, and Event cards/lists with consistent image aspect ratios, alt text, and fallback placeholders.

4. **Tests & Docs**
   - Add/update Core tests for Donor/Project/Event `imageAssetId` validation and public payload output.
   - Update `docs/` to document org public details attributes and catalog image asset support.
