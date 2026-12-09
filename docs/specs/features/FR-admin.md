# FR-admin: Platform admin

Status: current  
Related: [NFR-security](../quality/NFR-security.md)

## Summary

`/admin` for `service_admin` users: metrics snapshot, user list/grants, org overview.

## Actors and permissions

Only `platformRole === service_admin` (local: `SERVICE_ADMIN_UID`).

## User-facing behavior

- Metrics cards and a per-endpoint table showing completed request count, average latency, and maximum latency for the current Core instance
- Users: patch grants / roles as implemented
- Orgs listing
- Promote / demote `service_admin` from the Users table (Demote disabled for the signed-in admin)
- Grant / revoke platform AI capability

## Role mutations

- `PATCH /admin/users/:uid` with `{ platformRole: "service_admin" }` promotes; `{ platformRole: null }` demotes.
- Demotion clears `platformRole` with a full document replace so the field is removed (merge writes leave omitted keys intact).
- Guards: an admin cannot demote themselves; cannot demote the last remaining `service_admin`.
- The admin UI updates the row role badge from the PATCH response path without a full-page reload.

## Acceptance criteria

- [x] Non-admin cannot load admin APIs (403)
- [x] `service-admin` local uid can open `/admin`
- [x] Platform admin can be demoted to a regular user (last-admin and self-demote guards)
- [x] UI reflects the updated role without a full-page reload

## Data and APIs

- `GET /admin/metrics`, `/admin/users`, `/admin/orgs`
- `PATCH /admin/users/:uid` — `platformRole`, `grants`, `displayName`
- `DELETE /admin/users/:uid` — development / `DEV_ADMIN_DELETE` only
- Endpoint metrics are in-memory per Core instance and reset on restart; aggregate counters are persisted periodically on a best-effort basis.

## Non-goals

- Full customer support CRM
