# Move user file uploads directly to Cloud Storage

GitHub: [#74](https://github.com/msoe-vex/engen/issues/74) · Priority: P1

Core currently proxies user file uploads to storage. Move suitable uploads directly to storage so Core does not handle every byte while retaining authorization and upload controls.

## Acceptance criteria

- Start with notebook and organization assets; assess avatars and rubrics separately. Trusted worker transfers need not use the same flow.
- Core authorizes each upload, assigns a unique object key, and issues short-lived upload authorization. Configure browser CORS and signing permissions.
- Evaluate signed PUTs and signed policies for enforcing size and type constraints. Verify stored objects before marking uploads ready; handle abandoned or invalid objects, retries, and races.
- Preserve local development and test storage behavior, update callers and documentation, and test permissions, limits, completion, failures, and cleanup.
- Treat upload URLs as credentials and avoid logging them.

## Implementation Plan

1. **Storage Port & Signed Upload Support (`services/core/src/storage/`)**
   - Extend `StoragePort` (`storagePort.ts`) with optional/capability-aware methods for:
     - Generating a short-lived signed upload target (signed `PUT` URL or signed policy with `contentType` and `maxBytes` constraints).
     - Inspecting/verifying an uploaded object's existence, size, and content type (`headObject` / `statObject`).
     - Deleting unverified or abandoned objects.
   - Implement these in `gcsStorage.ts` for real GCS, while preserving `MemoryStorage` and fake-gcs local dev/test behavior (falling back to Core-proxied upload path when direct signing is unavailable).
   - Ensure signed upload URLs are never logged.

2. **Core Asset Lifecycle (`services/core/src/routes/assets.ts`)**
   - Update org asset (`POST /org/:orgId/assets`) and notebook asset (`POST /org/:orgId/notebook/:notebookId/assets`) creation to:
     - Authorize the caller, assign a unique object key, and persist the asset in `pending` state.
     - Return `{ asset, uploadUrl, uploadMethod, requiredHeaders, expiresAt }` (or local `uploadPath` fallback).
   - Add completion/verification endpoint(s) (`POST .../assets/:id/complete`):
     - Verify the object exists in storage and matches expected size/type constraints before transitioning `pending` -> `ready`.
     - If invalid or mismatched, delete the object and mark/return an error.
   - Handle retries (idempotent completion on already-`ready` assets) and cleanup of stale `pending` assets/objects.

3. **Website Upload Client (`website/src/`)**
   - Update the shared upload helper so it uploads bytes directly to `uploadUrl` (without Core auth headers on external GCS requests) and then calls Core's completion endpoint.
   - Keep local dev/test fallback working seamlessly when `uploadPath` is returned.

4. **Infrastructure, Tests & Docs**
   - Document/configure GCS bucket CORS for browser uploads and IAM signing permissions (`iam.serviceAccounts.signBlob` or equivalent).
   - Add Core unit/integration tests covering permissions, size/type limits, completion verification, idempotent retries, invalid/abandoned object cleanup, and local fallback.
   - Update `docs/` with the direct-upload architecture and API contract.
