# Service contracts

Local testing: [local-development](../guides/local-development.md). Architecture: [overview](../architecture/overview.md). Schema: [schema.md](./schema.md). Requirements: [specs](../specs/). Titles GenAI: [ADR-004](../architecture/decisions/ADR-004-agents-genai-gateway.md), [ADR-005](../architecture/decisions/ADR-005-genai-in-core.md). Notebook Judge: [ADR-007](../architecture/decisions/ADR-007-python-langgraph-judge.md).

## Client topology (who calls what)

```
Browser (website)
  ├─ Better Auth (Website /api/auth/*)
  ├─ Core REST ……………………… domain API (orgs, entries, assets, AI, rubrics/judgments)
  ├─ Collab WSS ………………… realtime Yjs
  ├─ local GenAI URL ……… Ollama / LM Studio (titles/captions only)
  └─ Next.js /api/* ………… optional same-origin BFF only (see below) — not a second domain API
```

**BFF (Backend for Frontend):** a small HTTP route that runs **in the Next.js website process** so the browser can call same-origin `/api/...` instead of a cross-origin service. It forwards the request (often with the user’s `Authorization` header) to Core or an external provider. BFFs are **not** where business logic or ACL should live long-term; prefer the browser → Core directly when CORS and cookies allow.

Core path style: **no `/v1/` prefix** (`/orgs/...`, `/ai/...`, `/health`, `/internal/...`).

Core validates structured request bodies and query strings with Fastify JSON Schema and bounds route parameters. Invalid requests return 400; JSON values are not implicitly coerced except where explicitly documented, such as numeric invite expiration. Fastify removes unknown properties from schemas that disallow them. Mutating actions without options accept no body or an empty JSON object and reject nonempty bodies; blank entry, notebook, custom rubric, and invite creation, profile bootstrap, saved-export creation, and rubric normalization also accept omitted bodies because they have defaults. JSON operations that require fields reject missing inputs, and PATCH bodies must include at least one field. Binary routes validate their stream separately: `BODY_LIMIT_BYTES` applies to both declared and chunked bodies, and a rubric upload also has a 20 MiB limit. Compiled PDF uploads must contain a PDF header in the first 1024 bytes.

See the [Core request-body inventory](./core-request-bodies.md) for the body rule for each mutating route.

## Website Next.js routes (`website/src/app/api`)

| Route today | Role | Disposition |
| --- | --- | --- |
| `POST /api/genai` | BYOK text generate (key in body) | **Keep as BYOK CORS BFF** (browser → Next → provider). Not Vertex; not Core. |
| `POST /api/genai/models` | BYOK list models | **Keep** alongside `/api/genai` for the same reason. |

Nothing else under `website/src/app/api` today. Page routes and Server Components are UI, not this table.

## Nested tenancy paths

Firestore / GCS nest under organizations (strictly singular):

- `org/{orgId}/member/{uid}`
- `org/{orgId}/team/{teamId}/member/{uid}`
- `org/{orgId}/notebook/{notebookId}`
- `org/{orgId}/notebook/{notebookId}/member/{memberId}` (roster credits)
- `org/{orgId}/notebook/{notebookId}/entry/{entryId}` (metadata + GCS pointers only)
- `org/{orgId}/notebook/{notebookId}/asset/{assetId}`
- `org/{orgId}/notebook/{notebookId}/rubric/{rubricId}`
- `org/{orgId}/notebook/{notebookId}/judgment/{judgmentId}`
- Top-level: `user/{uid}`, `invite/{inviteId}`

HTTP uses short `/orgs/...` routes that map to the nested collections.

Collab document names: `org:{orgId}:notebook:{notebookId}:entry:{entryId}`

## Core (`services/core`)

Auth: `Authorization: Bearer <Firebase ID token | local uid>`

### Health / session / users

- `GET /health`
- `GET /auth/session`
- `POST /user/me/bootstrap`
- `GET /user/me` — includes `secondaryEmails[]` (no verify tokens)
- `PATCH /user/me` — `{ displayName?, imageAssetId?, preferences? }` — account defaults only; does **not** mutate org member overrides
  Preferences (non-secret): `theme`, `defaultAuthors`, `genai.{enabled,provider,models,baseUrls}`, `lastOrgId`, `explorerSort`. **Never store API keys.**
- `DELETE /user/me` — self-service account wipe (Core metadata); **409 `sole_owner`** + `orgIds[]` if sole owner of any org. Website follows with `DELETE /api/account` (Better Auth for signed-in user only). Does **not** delete org notebooks (#48 P1).
- `PUT /user/me/avatar` — binary image upload for account default photo; `GET /user/me/avatar/url`; `DELETE /user/me/avatar`
- `POST /user/me/secondary-emails` `{ email }` — rejects **409 `email_taken`** if the address is another account’s primary or verified secondary (or already claimed); sends verify via `NotificationPort`
- `POST /user/me/secondary-emails/verify` `{ token }`
- `POST /user/me/secondary-emails/resend` `{ email }` — replaces the unverified address's token and sends a link valid for 24 hours
- `DELETE /user/me/secondary-emails/:email` — releases the email uniqueness claim

### Organizations

- `GET/POST /orgs`
- `GET/PATCH/DELETE /orgs/:orgId` — PATCH may include `name`, `slug` (unique), `publicPage` (`visibility`, `about` / legacy `mission`, `logoAssetId`, announcement, cta, `sections`). Name/slug changes refresh `profile/*/orgMembership/{orgId}` summaries. DELETE clears member reverse indexes.
- `GET/POST /orgs/:orgId/members`, `PATCH/DELETE /orgs/:orgId/members/:uid` — PATCH `{ role?, status?: active|alumni, imageAssetId?, displayName?, title?, public? }`. `status` / `alumniAt` are **cosmetic People labels only** — they do not change ACL/RBAC (#61). Members may DELETE their own membership to leave; deleting another member requires admin privileges, and the last owner cannot leave or be removed. DELETE also removes `profile/{uid}/orgMembership/{orgId}` (+ team memberships).
- `GET/PUT/DELETE /orgs/:orgId/donors|projects|events|social-links[/:itemId]` — org catalogs; each item has `public?: boolean` (default true). Site chrome + section gates via `PATCH /orgs/:orgId`.
- `GET/POST /orgs/:orgId/invites`, `DELETE /orgs/:orgId/invites/:inviteId` — create may send email via `NotificationPort`; `status`: `pending`\|`accepted`\|`revoked` (DELETE soft-revokes pending invites)
- `POST /invites/:inviteId/accept` — rejects expired/revoked invites; optional email match when invite has an email. **Merge-on-accept:** if already a member, preserves `title` / `imageAssetId` / `status` / `alumniAt` / `public` / custom `displayName` and never demotes role; refreshes email + membership index only.
  Create sets `expiresAt` (default 14 days, `INVITE_TTL_DAYS` / body `expiresInDays`)

### Public (no auth)

Headless CMS endpoints for public organization data and published PDF documents. Accessible when `org.publicPage.visibility === "public"`.

- `GET /public/o/:slug` — full org public page bundle (profile, logoUrl, donors, projects, events, members, social, publications); omits items with `public === false` and whole sections with `sections.<key> === false`
- `GET /public/o/:slug/projects` — list public projects (`public !== false`)
- `GET /public/o/:slug/donors` — list public donors/sponsors (`public !== false`)
- `GET /public/o/:slug/events` — list public events (`public !== false`)
- `GET /public/o/:slug/members` — list public members (`public !== false`)
- `GET /public/o/:slug/social` — list public social links (`public !== false`)
- `GET /public/o/:slug/publications` — list published PDF documents explicitly marked `visibility: "public"`. Returns publication name, notebook title, and direct PDF url. **Unlisted** publications (which require the direct unguessable key) and **private** notebooks are excluded from this catalog. No internal IDs leaked.
- `GET /public/o/:slug/publications/:key` — metadata for an individual public or unlisted publication (returns org name/slug, notebook title/subtitle, publication name, visibility, and canonical PDF `url`). Zero internal database IDs leaked.
- `GET /public/o/:slug/publications/:key/pdf` — streams compiled PDF bytes for this publication through Core (default); `?json=1` returns `{ url }` storage/signed URL.
- `GET /public/o/:slug/assets/:assetId` — streams public org assets (images, logos) with caching headers, decoupled from GCS credentials.

### Org teams (ACL groups)

- `GET/POST /orgs/:orgId/teams`
- `GET/PATCH/DELETE /orgs/:orgId/teams/:teamId`
- `GET /orgs/:orgId/teams/:teamId/members`
- `PUT/DELETE /orgs/:orgId/teams/:teamId/members/:uid`

### Notebooks

- `GET/POST /orgs/:orgId/notebooks` — **POST create is org admin+ only** (#46)
- `GET/PATCH/DELETE /orgs/:orgId/notebooks/:notebookId`  
  PATCH (settings / ACL / branding / phases / `contributorUids` / legacy share fields) is **org admin+ only** (#46). Prefer **Share links** APIs below for publish.  
- Phases use `DELETE …/phases/:phaseId` to move to Trash, `POST …/phases/:phaseId/restore` to restore, and `DELETE …/phases/:phaseId/permanent` to purge a trashed phase. These operations require org admin+ and a writable notebook. Settings PATCH cannot remove phases or change their Trash state. Entries referencing a trashed or missing phase are invalid.
  Public URL shape: `/o/:orgSlug/n/:key` (per share link)  
  DELETE cascades entries/assets/rubrics/judgments GCS blobs + subcollections (admin+)
- `POST /orgs/:orgId/notebooks/:notebookId/archive` — sets `archivedAt`, locks notebook into read-only mode (admins/owners only; blocks entry/folder/asset/contributor/rubric/judge/compile mutations with 403)
- `POST /orgs/:orgId/notebooks/:notebookId/unarchive` — clears `archivedAt`, restores write permissions (admins/owners only)

### Notebook folders

- `POST /orgs/:orgId/notebooks/:notebookId/folders` — `{ name, parentId?, order? }`
- `PATCH /orgs/:orgId/notebooks/:notebookId/folders/:folderId`
- `DELETE /orgs/:orgId/notebooks/:notebookId/folders/:folderId` — clears entry `folderId`s

### Notebook roster (credits)

- Preferred: `PATCH /orgs/:orgId/notebooks/:notebookId` with `{ contributorUids: string[] }` (org member uids only; order = credits order) — **admin+**; members who edit entries are still auto-added via Core
- `GET /orgs/:orgId/notebooks/:notebookId/members` — resolves `contributorUids` to display rows (`name`/`role`/`imageAssetId` from org members); falls back to legacy roster docs; `?trashed=1` for soft-deleted legacy only
- Legacy: `POST/PATCH/DELETE …/members/:memberId` (+ restore/permanent) — **admin+**

### Entries

- `GET/POST /orgs/:orgId/notebooks/:notebookId/entries`
- Explorer search is **client-side metadata-only** (title/authors/phase/date on the loaded entries map). There is no `…/entries/search` or TipTap body-scan API ([ADR-012](../architecture/decisions/ADR-012-metadata-only-entry-filter.md)).
- `POST /orgs/:orgId/notebooks/:notebookId/entries/reorder`  
  `{ mode: "explorer" | "day", orderedIds[], folderId?, date? }`  
  - `explorer` → `explorerOrder` (file tree)  
  - `day` → `order` (calendar/compile same-day tiebreaker)
- `GET/PATCH/DELETE /orgs/:orgId/notebooks/:notebookId/entries/:entryId` — `DELETE` soft-deletes (`deletedAt`); SSE `entry.upserted`. PATCH may include `tags` and `hidden`.
- `POST .../entries/:entryId/restore` — clear `deletedAt`
- `DELETE .../entries/:entryId/permanent` — hard-delete TipTap/Yjs + metadata (+ comments); rejects a live entry with 409; SSE `entry.deleted`
- `GET/PUT .../entries/:entryId/content` (TipTap JSON via GCS). `PUT …?generation=<id>` returns `410` unless it matches the entry's `contentGeneration` (empty when unset).
- `GET/POST …/entries/:entryId/comments` — thread body in MetadataStore; TipTap `commentAnchor` mark holds `commentId` (Yjs); POST may include `mentionedUids` (org members → `NotificationPort` `comment_mention`)
- `PATCH/DELETE …/entries/:entryId/comments/:commentId` — PATCH `{ body?, resolved? }`; SSE `comment.upserted` / `comment.deleted`; denorm `openCommentCount` / `commentCount` on entry
- `GET /orgs/:orgId/notebooks/:notebookId/events` — **SSE** metadata fanout (`text/event-stream`). Auth: `Authorization: Bearer …` (use `fetch`, not `EventSource`). Events: `entry.upserted`, `entry.deleted`, `notebook.updated`, `entries.changed`, `rubrics.changed`, `comment.upserted`, `comment.deleted`, `job.*`, `ping`. Website must not open Firestore listeners.

Entry ordering axes: `date` + `order` (compile/calendar); `folderId` + `explorerOrder` (explorer).

### Assets

- `GET/POST /org/:orgId/notebook/:notebookId/assets` — create may set `usedByEntryId`; creates `pending` metadata and returns a short-lived signed `uploadUrl` (`PUT` in GCS, `POST` in `fake-gcs-server`), or `uploadPath` in `MemoryStorage` unit tests.
- `POST .../assets/:assetId/complete` — verifies the uploaded object exists in storage and matches size (`<= MAX_ASSET_BYTES`) and `contentType` before marking `ready` (deletes invalid objects).
- `PUT .../assets/:assetId/content` — `MemoryStorage` unit-test fallback only; returns **403** when direct storage is active.
- `GET .../assets/:assetId/url` — signed read URL
- `DELETE .../assets/:assetId` — deletes GCS objects

### Org assets (avatars / public CMS media)

- `GET/POST /org/:orgId/assets` — admin write (returns signed `uploadUrl` + `uploadMethod` or `MemoryStorage` `uploadPath`); members may list
- `POST /org/:orgId/assets/:assetId/complete` — verifies uploaded object in storage before marking `ready`
- `PUT /org/:orgId/assets/:assetId/content` — `MemoryStorage` unit-test fallback only; returns **403** when direct storage is active
- `GET /org/:orgId/assets/:assetId/url` — signed read (org members)
- `DELETE /org/:orgId/assets/:assetId` — admin; clears GCS `organizations/{orgId}/assets/{assetId}/compressed`

> **Note:** Website callers use `uploadOrgAsset` / `uploadNotebookAsset` in `website/src/lib/api/api.ts` (`create → direct upload → complete`). Rubrics (`services/core/src/routes/judge.ts`) still upload through Core. Clients should preflight with `assertUploadSize` from `@engineering-notebook/shared`.

### Exports (compiled PDF)

- `GET /orgs/:orgId/notebooks/:notebookId/exports` — list retained compile PDFs (max 10) + `latestExportId`
- `PUT /orgs/:orgId/notebooks/:notebookId/exports/:exportId/content` — PDF bytes for preview; writes unversioned preview (`latest.pdf`) without consuming a version slot; updates `lastPreviewAt`; **64 MiB** limit
- `POST /orgs/:orgId/notebooks/:notebookId/exports/save` — `{ label? }` snapshot current preview into a permanent saved version; **409** at `MAX_COMPILE_EXPORTS` (10)
- `PATCH /orgs/:orgId/notebooks/:notebookId/exports/:exportId` — `{ label }` rename a version
- `GET /orgs/:orgId/notebooks/:notebookId/exports/:exportId/url` — signed URL (`latest` → preview or `latestExportId`)
- `DELETE /orgs/:orgId/notebooks/:notebookId/exports/:exportId` — move a saved version to Trash (share links retarget to next latest or revoke; deleting latest promotes the next newest); `GET …/exports?trashed=1` lists trashed versions; `POST …/exports/:exportId/restore` restores without republishing; `DELETE …/exports/:exportId/permanent` purges only a trashed version (409 otherwise).

### Share links (public PDF URLs)

- `GET /orgs/:orgId/notebooks/:notebookId/share-links` — active links (`?includeRevoked=1` for history); migrates legacy `publicKey` once
- `POST /orgs/:orgId/notebooks/:notebookId/share-links` — `{ name, exportId }` → new UUID `key` (admin+)
- `PATCH /orgs/:orgId/notebooks/:notebookId/share-links/:linkId` — `{ name?, exportId? }` (admin+)
- `DELETE /orgs/:orgId/notebooks/:notebookId/share-links/:linkId` — revoke (removes public key lookup) (admin+)
- Public URL shape: `/o/:orgSlug/n/:key`

### Static assets

- Static BusyTeX / LaTeX package proxy routes were removed (#34); compile uses server LuaLaTeX only

### Admin (`service_admin`)

- `GET /admin/metrics` — aggregate counters and `endpoints` entries (`method`, route template `route`, `requests`, `averageLatencyMs`, `maxLatencyMs`); endpoint entries cover completed requests on the responding Core instance since startup.
- `GET /admin/users`, `GET /admin/users/:uid`
- `PATCH /admin/users/:uid` — body may include `platformRole` (`"service_admin"` | `null`), `grants`, `displayName`. `null` clears the role (full document replace). Rejects self-demote and demoting the last `service_admin`.
- `DELETE /admin/users/:uid` — development / `DEV_ADMIN_DELETE` only; cascades org members, `orgMembership` indexes, team memberships, contributor scrub, email claims, invites, then `profile` + `user` docs. Pair with website `DELETE /api/admin/users/:uid` for Better Auth sessions/accounts.
- `GET /admin/orgs`

### Internal (collab)

- `POST /internal/collab/lease` — authenticated instance requests or renews the single active lease using `{ ownerId }`; returns `{ token, validForMs }` or 409 while another instance holds it.
- `POST /internal/collab/flush` — requires `{ orgId, notebookId, entryId, leaseToken, sequence, yjsBase64 }`; returns 409 for expired leases or stale sequences. A successful write atomically publishes a new GCS snapshot pointer.
- `POST /internal/collab/connections`
- `GET /internal/collab/yjs`

### Notebook jobs (user + worker) — [ADR-006](../architecture/decisions/ADR-006-compile-job.md), [ADR-013](../architecture/decisions/ADR-013-cloud-tasks-http-workers.md)

Firestore: `organizations/{orgId}/notebooks/{notebookId}/jobs/{jobId}` (+ `jobLocks/` for single-flight).

- `POST /org/:orgId/notebook/:notebookId/jobs` — `{ type, resourceKey?, payload? }` → `202 { jobId }` | `409 { jobId }` (in flight) | `503` (dispatch unavailable) | `429` `{ error, code: "rate_limited", retryAfterSec }` for `compile` (member 1/5m, admin+ 1/m, shared per uid). The website shows `Rate limit reached. Try again in …` from `retryAfterSec`. Judge jobs must use the judgment or rubric endpoints, which keep user credentials out of generic job payloads. Backup jobs must use the backup endpoints.
- `GET /orgs/:orgId/notebooks/:notebookId/jobs/:jobId`
- `POST …/compile` — shortcut for compile. Optional body `{ filter?: { include?: string[], exclude?: string[] }, confirmEmpty?: boolean }`. Records matching entry IDs, saved compile settings, and the filter on the job. Empty include matches all eligible entries; exclude wins; hidden, trashed, and template entries stay out. Zero matches return `409 no_matching_entries` unless `confirmEmpty` is true.
- `GET/PUT …/compile/settings` — read or replace versioned layout settings. Accessors, including archived notebooks, may inspect saved settings. Writes require notebook edit permission and are last-write-wins.
- Backup routes ([format](./backup-archive.md)) return `202 { jobId }`, `409 job_in_flight`, or `503 job_dispatch_unavailable`. Export and import preview share the compile rate limit. Poll `GET …/jobs/:jobId` for `statusMessage`, `progress`, and `result`.
- `POST …/backup/export` — optional `{ scope?: "full"|"entries"|"settings", entryIds?, folderIds?, includePublications?, includeSource? }`. Allowed on archived notebooks. `GET …/backup/export/:jobId` returns a short-lived download URL for the requester after success.
- `POST …/backup/import/upload` — `{ byteSize }` (≤ 1 GiB) → `{ uploadId, uploadUrl, uploadMethod, requiredHeaders }`. The URL is a signed storage URL; with `MemoryStorage` it is the relative `PUT …/backup/import/upload/:uploadId`.
- `POST …/backup/import` — `{ uploadId }` enqueues a preview job whose `result` is a `BackupPreview`.
- `POST …/backup/import/:jobId/apply` — `{ mode?: "all"|"entries", conflict?: "copy"|"replace"|"skip", publicationIds?: string[] }` enqueues the import once; `result` is `{ added, copied, replaced, skipped, publications }`. `DELETE …/backup/import/:jobId` discards the preview. Only the requester can do either.

**Dispatch:** `JOB_DISPATCH=http` | `tasks` (deploy default) | `none`. Compose uses `http`. HTTP and Tasks send `{ version, jobId, orgId, notebookId, type }` to `POST /internal/jobs/run` on the worker. Workers accept `x-internal-secret` or a Cloud Tasks OIDC bearer token.

Internal generic (header `x-internal-secret`):

- `POST /internal/jobs/:jobId/progress` — `{ orgId, notebookId, status?, progress?, stage?, detail? }`
- `POST /internal/jobs/:jobId/complete` — `{ orgId, notebookId, result? }`
- `POST /internal/jobs/:jobId/fail` — `{ orgId, notebookId, error? }`
- `POST /internal/jobs/reconcile-dispatch` — redispatch due outbox rows; accepts `X-Internal-Secret` or the Cloud Scheduler OIDC token.
- `POST /internal/backup/transfer` — `{ transfer: "read-archive"|"write-archive"|"finish-archive"|"write-pdf" }` returns a signed URL for direct transfer, or `url: null` to send bytes through Core.
- `POST /internal/backup/import/preview`, `GET /internal/backup/import/destination` — finish a preview job; read existing entry IDs and versions.
- `PUT /internal/backup/import/asset|content|pdf`, `POST /internal/backup/import/apply` — stage blobs under the lease, then publish all writes and complete the job atomically.

Internal compile helpers:

- `GET /internal/compile/snapshot?orgId&notebookId` — **metadata only** (`schema: paths-v1`): entry `tipTapGcsPath`, assets `{ contentType, gcsPath }` (no base64 / TipTap bodies)
- `GET /internal/storage/object?orgId&notebookId&key=` — stream notebook-scoped GCS object (worker pull). With `x-accept-signed-url`, objects over 24 MiB return `{ url }` and the `x-signed-url` header.
- `GET /internal/compile/asset-ref?orgId&notebookId&assetId=` — resolve `{ contentType, gcsPath }` for TipTap-discovered ids
- `PUT /internal/compile/export?orgId&notebookId&jobId=&exportId=latest&leaseId=` — stages the PDF, then publishes `latest` only if the job still owns the lock and, for lease-required jobs, the matching lease. Completes the job on success.
- `POST /internal/compile/progress` | `/failed` — thin wrappers around job progress/fail; progress accepts `stage` (`prepare`|`build`|`save`) and `detail`. Lease-required jobs reject these callbacks unless `leaseId` matches the current lease.
- Legacy `POST /internal/jobs/:jobId/progress|complete|fail` likewise cannot mutate a lease-required job without that lease.

SSE: `job.progress` | `job.done` | `job.failed` (fields include `jobType`; progress may include `stage`, `detail`)

### Judge / rubrics

Extract and score are **separate** jobs (Python LangGraph worker — [ADR-007](../architecture/decisions/ADR-007-python-langgraph-judge.md); `payload.phase`: `normalize` | `score`).

- `POST …/rubrics` — raw body + `Content-Type` (+ optional `X-Rubric-Name`) → `201` rubric (`status: uploaded`)
- `POST …/rubrics/custom` `{ name?, matrix? }` → `201` blank/custom rubric (`status: ready`)
- `GET …/rubrics` | `GET …/rubrics?trashed=1` | `GET …/rubrics/:rubricId`
- `PATCH …/rubrics/:rubricId` `{ name?, matrix? }` → edit matrix (sets `ready`)
- `DELETE …/rubrics/:rubricId` — soft-delete (Trash); `POST …/restore`; `DELETE …/permanent` rejects live rubrics with 409.
- `POST …/rubrics/:rubricId/normalize` `{ inference?, byok? }` → `202 { jobId }` extract PDF/text → matrix only
- `POST …/judge` `{ rubricId, inference?, byok? }` → `202 { jobId, judgmentId }` | `409` in flight  
  - Requires rubric `status: ready` with categories (not trashed)  
  - BYOK keys are **dispatch-only**; `vertex` needs `platformAi` / service admin
- `GET …/judgments` | `GET …/judgments/:judgmentId`
- `PATCH …/judgments/:judgmentId` with `{ "name": "…" }` sets a non-empty grade display name (up to 200 characters), leaving its original rubric name intact; archived notebooks, running grades, and trashed grades cannot be renamed.
- `GET …/judgments?trashed=1` lists trashed grades. `DELETE …/judgments/:id` moves a completed or failed grade to Trash; running grades return 409. `POST …/judgments/:id/restore` restores it; `DELETE …/judgments/:id/permanent` purges only a trashed grade (409 otherwise).
- `DELETE …/judgments` — move all completed and failed grades to Trash; running grades remain active.

Internal: `GET/PATCH /internal/judge/rubric`, `POST /internal/judge/normalize-complete`, `POST /internal/judge/progress|complete|failed`, `POST /internal/ai/complete` (unified Vertex + BYOK; `/internal/ai/byok` alias). Lease-required normalize and score jobs accept rubric, judgment, and failure writes only from the current lease.

Normalized shape: `RubricMatrix` — criteria rows × level columns (label, points, description) + `totalMaxPoints`. Judgment includes awarded level per criterion, `entryIds`, an optional display `name`, and denormalized `rubricName`.

## Collaboration (`services/collab`)

- `WSS /` (Hocuspocus)
  - Auth token required unless `COLLAB_AUTH_DISABLED=true`
  - Org / notebook access checked from document name
  - Debounced flush → Core `/internal/collab/flush` (Yjs body)
  - Website mirrors TipTap JSON with `PUT …/entries/:id/content` after the provider is synced (keeps compile / `GET …/content` current). An empty Yjs document is seeded from `GET …/content` first. Collab load and flush return `410` for a stale `generation`.

## GenAI titles / captions ([ADR-004](../architecture/decisions/ADR-004-agents-genai-gateway.md), [ADR-005](../architecture/decisions/ADR-005-genai-in-core.md))

Website orchestrates **titles and captions only**. Notebook **Judge** is a separate server job — see **Judge / rubrics** above ([ADR-007](../architecture/decisions/ADR-007-python-langgraph-judge.md)).

### Inference (titles/captions)

| Provider | Hop |
| --- | --- |
| `local` | Browser → user base URL (`http://localhost:11434`) |
| BYOK (`openai` / `gemini` / `anthropic` / …) | Browser → provider, or browser → `POST /api/ai/complete` (CORS BFF; alias `/api/genai`) → provider. Keys ephemeral ([ADR-003](../architecture/decisions/ADR-003-byok-keys-local.md)). **Not Core.** |
| `vertex` | Browser → Core `POST /ai/complete` (Bearer + `grants.platformAi` or service_admin) |

- `POST /ai/complete` — **Vertex only**; one model turn per request. Reject BYOK/local here.
- BYOK model list stays on `POST /api/ai/models` (alias `/api/genai/models`, or browser-direct if the provider allows).

Judge worker inference uses Core `/internal/ai/complete` (Vertex + BYOK dispatch), not the browser audit loop. The old `/audits` collection and browser-orchestrated scorecards are **removed**.

## Agents — removed

Former `services/agents` deleted. Vertex proxy lives on Core; notebook Judge lives in `services/judge`.

### Email preferences

`GET|PATCH /user/me/email-preferences` reads or updates optional email categories for the verified account email. `POST /email/unsubscribe/inspect` checks an opaque token without changing the preference; `POST /email/unsubscribe` applies the opt-out. Both take `{ token }` in the request body. Tokens do not expire, repeated opt-outs succeed, and old tokens become invalid when the category is re-enabled. Security and verification emails do not use these preferences.

`POST /email/unsubscribe/resend` accepts `{ email, category }` to send a new link, subject to per-IP and per-address rate limits. The website's `POST /api/email/unsubscribe?token=...` accepts the RFC 8058 form field `List-Unsubscribe=One-Click` and forwards the token to Core. The URL is a credential and requires HTTPS.

### `POST /admin/asset-takedowns`

Service-admin only. Takes `orgId`, `assetId`, optional `notebookId`, and a short `reason`, or `uid` and `reason` for an account avatar. Deletes the stored files and metadata and records an audit entry; see the [copyright takedown runbook](../ops/runbooks/copyright-takedown.md) for limits and follow-up.

### `GET /admin/logs`
Service-admin only. Queries Cloud Run structured logs via `LoggingPort` (`GcpLoggingAdapter` in production, `MemoryLoggingAdapter` locally).
Query params: `service`, `severity` (`ALL`, `INFO`, `WARNING`, `ERROR`), `search`, `limit` (1–200).
