# Core request-body inventory

This inventory describes Core mutating routes. Exact fields and limits live in the linked route schemas and [shared schemas](../../services/core/src/http/validate.ts); authentication and authorization still apply. GET and OPTIONS routes have no documented request body.

- **No options:** no body or `{}`; nonempty bodies are rejected by the shared route hook.
- **Optional JSON:** an omitted body uses defaults; when supplied, JSON must match the route schema. This includes deliberately blank creation and operations where defaults define the same action.
- **JSON required:** send a JSON body matching the route schema. PATCH bodies must contain at least one property; required fields and business rules are specified by the linked schema and handler.
- **Binary stream:** raw content is handled separately, subject to body limits and route-specific checks.
- **Special:** authenticated dead-letter callbacks acknowledge invalid or missing envelopes to prevent endless retries.

`${section}` denotes the organization catalog sections registered by the route loop. This inventory is a snapshot; update it when Core routes or body rules change.

| Method and route | Body | Definition |
| --- | --- | --- |
| `DELETE /admin/users/:uid` | No options | [routes/admin.ts](../../services/core/src/routes/admin.ts) |
| `DELETE /internal/metadata/doc/*` | No options | [routes/internalMetadata.ts](../../services/core/src/routes/internalMetadata.ts) |
| `DELETE /org/:orgId` | No options | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `DELETE /org/:orgId/${section}/:itemId` | No options | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `DELETE /org/:orgId/assets/:assetId` | No options | [routes/assets.ts](../../services/core/src/routes/assets.ts) |
| `DELETE /org/:orgId/invites/:inviteId` | No options | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `DELETE /org/:orgId/members/:uid` | No options | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `DELETE /org/:orgId/notebook/:notebookId` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/assets/:assetId` | No options | [routes/assets.ts](../../services/core/src/routes/assets.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/entry/:entryId` | No options | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/entry/:entryId/comments/:commentId` | No options | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/entry/:entryId/permanent` | No options | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/exports/:exportId` | No options | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/exports/:exportId/permanent` | No options | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/folders/:folderId` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/judgments` | No options | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/judgments/:judgmentId` | No options | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/judgments/:judgmentId/permanent` | No options | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/members/:memberId` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/members/:memberId/permanent` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/phases/:phaseId` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/phases/:phaseId/permanent` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/rubric/:rubricId` | No options | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/rubric/:rubricId/permanent` | No options | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `DELETE /org/:orgId/notebook/:notebookId/share-links/:linkId` | No options | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `DELETE /org/:orgId/teams/:teamId` | No options | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `DELETE /org/:orgId/teams/:teamId/members/:uid` | No options | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `DELETE /user/me` | No options | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `DELETE /user/me/avatar` | No options | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `DELETE /user/me/secondary-emails/:email` | No options | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `PATCH /admin/users/:uid` | JSON required | [routes/admin.ts](../../services/core/src/routes/admin.ts) |
| `PATCH /internal/judge/rubric` | JSON required | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `PATCH /internal/metadata/doc/*` | JSON required | [routes/internalMetadata.ts](../../services/core/src/routes/internalMetadata.ts) |
| `PATCH /org/:orgId` | JSON required | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `PATCH /org/:orgId/members/:uid` | JSON required | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `PATCH /org/:orgId/notebook/:notebookId` | JSON required | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `PATCH /org/:orgId/notebook/:notebookId/entry/:entryId` | JSON required | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `PATCH /org/:orgId/notebook/:notebookId/entry/:entryId/comments/:commentId` | JSON required | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `PATCH /org/:orgId/notebook/:notebookId/exports/:exportId` | JSON required | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `PATCH /org/:orgId/notebook/:notebookId/folders/:folderId` | JSON required | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `PATCH /org/:orgId/notebook/:notebookId/members/:memberId` | JSON required | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `PATCH /org/:orgId/notebook/:notebookId/rubric/:rubricId` | JSON required | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `PATCH /org/:orgId/notebook/:notebookId/share-links/:linkId` | JSON required | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `PATCH /org/:orgId/teams/:teamId` | JSON required | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `PATCH /user/me` | JSON required | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `PATCH /user/me/email-preferences` | JSON required | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `POST /admin/asset-takedowns` | JSON required | [routes/admin.ts](../../services/core/src/routes/admin.ts) |
| `POST /ai/complete` | JSON required | [routes/ai.ts](../../services/core/src/routes/ai.ts) |
| `POST /email/unsubscribe` | JSON required | [notifications/emailPreferences.ts](../../services/core/src/notifications/emailPreferences.ts) |
| `POST /email/unsubscribe/inspect` | JSON required | [notifications/emailPreferences.ts](../../services/core/src/notifications/emailPreferences.ts) |
| `POST /email/unsubscribe/resend` | JSON required | [notifications/emailPreferences.ts](../../services/core/src/notifications/emailPreferences.ts) |
| `POST /internal/ai/byok` | JSON required | [routes/ai.ts](../../services/core/src/routes/ai.ts) |
| `POST /internal/ai/complete` | JSON required | [routes/ai.ts](../../services/core/src/routes/ai.ts) |
| `POST /internal/collab/authorize` | JSON required | [routes/internalService.ts](../../services/core/src/routes/internalService.ts) |
| `POST /internal/collab/connections` | Optional JSON | [routes/internalService.ts](../../services/core/src/routes/internalService.ts) |
| `POST /internal/collab/flush` | JSON required | [routes/internalService.ts](../../services/core/src/routes/internalService.ts) |
| `POST /internal/compile/failed` | JSON required | [routes/internalCompile.ts](../../services/core/src/routes/internalCompile.ts) |
| `POST /internal/compile/progress` | JSON required | [routes/internalCompile.ts](../../services/core/src/routes/internalCompile.ts) |
| `POST /internal/jobs/:jobId/complete` | JSON required | [routes/internalJobs.ts](../../services/core/src/routes/internalJobs.ts) |
| `POST /internal/jobs/:jobId/fail` | JSON required | [routes/internalJobs.ts](../../services/core/src/routes/internalJobs.ts) |
| `POST /internal/jobs/:jobId/progress` | JSON required | [routes/internalJobs.ts](../../services/core/src/routes/internalJobs.ts) |
| `POST /internal/jobs/dead-letter` | Special | [routes/internalJobs.ts](../../services/core/src/routes/internalJobs.ts) |
| `POST /internal/judge/complete` | JSON required | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /internal/judge/failed` | JSON required | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /internal/judge/normalize-complete` | JSON required | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /internal/judge/progress` | JSON required | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /internal/metadata/batch` | JSON required | [routes/internalMetadata.ts](../../services/core/src/routes/internalMetadata.ts) |
| `POST /internal/metadata/query/:collection` | JSON required | [routes/internalMetadata.ts](../../services/core/src/routes/internalMetadata.ts) |
| `POST /internal/notify` | JSON required | [routes/internalService.ts](../../services/core/src/routes/internalService.ts) |
| `POST /invites/:inviteId/accept` | No options | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `POST /org` | JSON required | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `POST /org/:orgId/assets` | JSON required | [routes/assets.ts](../../services/core/src/routes/assets.ts) |
| `POST /org/:orgId/invites` | Optional JSON | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `POST /org/:orgId/members` | JSON required | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `POST /org/:orgId/notebook/:notebookId/archive` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `POST /org/:orgId/notebook/:notebookId/assets` | JSON required | [routes/assets.ts](../../services/core/src/routes/assets.ts) |
| `POST /org/:orgId/notebook/:notebookId/backup/export` | No options | [routes/backup.ts](../../services/core/src/routes/backup.ts) |
| `POST /org/:orgId/notebook/:notebookId/backup/import` | ZIP body (`application/zip`) | [routes/backup.ts](../../services/core/src/routes/backup.ts) |
| `POST /org/:orgId/notebook/:notebookId/compile` | Optional JSON | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `POST /org/:orgId/notebook/:notebookId/entries` | Optional JSON | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `POST /org/:orgId/notebook/:notebookId/entry/:entryId/comments` | JSON required | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `POST /org/:orgId/notebook/:notebookId/entry/:entryId/restore` | No options | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `POST /org/:orgId/notebook/:notebookId/entry/reorder` | JSON required | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `POST /org/:orgId/notebook/:notebookId/exports/:exportId/restore` | No options | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `POST /org/:orgId/notebook/:notebookId/exports/save` | Optional JSON | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `POST /org/:orgId/notebook/:notebookId/folders` | JSON required | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `POST /org/:orgId/notebook/:notebookId/jobs` | JSON required | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `POST /org/:orgId/notebook/:notebookId/judge` | JSON required | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /org/:orgId/notebook/:notebookId/judgments/:judgmentId/restore` | No options | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /org/:orgId/notebook/:notebookId/members` | JSON required | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `POST /org/:orgId/notebook/:notebookId/members/:memberId/restore` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `POST /org/:orgId/notebook/:notebookId/phases/:phaseId/restore` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `POST /org/:orgId/notebook/:notebookId/rubric/:rubricId/normalize` | Optional JSON | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /org/:orgId/notebook/:notebookId/rubric/:rubricId/restore` | No options | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /org/:orgId/notebook/:notebookId/rubric/custom` | Optional JSON | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /org/:orgId/notebook/:notebookId/rubrics` | Binary stream | [routes/judge.ts](../../services/core/src/routes/judge.ts) |
| `POST /org/:orgId/notebook/:notebookId/share-links` | JSON required | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `POST /org/:orgId/notebook/:notebookId/unarchive` | No options | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `POST /org/:orgId/notebooks` | Optional JSON | [routes/notebooks.ts](../../services/core/src/routes/notebooks.ts) |
| `POST /org/:orgId/teams` | JSON required | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `POST /user/me/bootstrap` | Optional JSON | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `POST /user/me/secondary-emails` | JSON required | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `POST /user/me/secondary-emails/resend` | JSON required | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `POST /user/me/secondary-emails/verify` | JSON required | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `POST /user/me/verification/resend-gate` | No options | [routes/user.ts](../../services/core/src/routes/user.ts) |
| `PUT /internal/compile/export` | Binary stream | [routes/internalCompile.ts](../../services/core/src/routes/internalCompile.ts) |
| `PUT /internal/metadata/doc/*` | JSON required | [routes/internalMetadata.ts](../../services/core/src/routes/internalMetadata.ts) |
| `PUT /org/:orgId/${section}/:itemId` | Optional JSON | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `PUT /org/:orgId/assets/:assetId/content` | Binary stream | [routes/assets.ts](../../services/core/src/routes/assets.ts) |
| `PUT /org/:orgId/notebook/:notebookId/assets/:assetId/content` | Binary stream | [routes/assets.ts](../../services/core/src/routes/assets.ts) |
| `PUT /org/:orgId/notebook/:notebookId/compile/settings` | JSON required | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `PUT /org/:orgId/notebook/:notebookId/entry/:entryId/content` | JSON required | [routes/entries.ts](../../services/core/src/routes/entries.ts) |
| `PUT /org/:orgId/notebook/:notebookId/exports/:exportId/content` | Binary stream | [routes/exports.ts](../../services/core/src/routes/exports.ts) |
| `PUT /org/:orgId/teams/:teamId/members/:uid` | No options | [routes/orgs.ts](../../services/core/src/routes/orgs.ts) |
| `PUT /user/me/avatar` | Binary stream | [routes/user.ts](../../services/core/src/routes/user.ts) |
