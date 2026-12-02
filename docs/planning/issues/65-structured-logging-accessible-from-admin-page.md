# #65 — Structured logging accessible from /admin page

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/65
- **Priority:** P2
- **Status:** Open

## Decision
Use **Option A (Cloud Logging API)** behind a **`LoggingPort`** abstraction:
- **Writing logs:** All services emit single-line structured JSON to `stdout` (`severity`, `message`, `service`, `requestId`/`trace`, `uid`, `orgId`, `durationMs`, `err`), which Cloud Run automatically ingests into Cloud Logging.
- **Reading logs (`/admin`):** `LoggingPort` provides `queryLogs(...)`:
  - **GCP adapter (`GcpLoggingAdapter`):** Uses `@google-cloud/logging` (`logging.getEntries(...)`) filtered by `resource.type="cloud_run_revision"`, service name, severity, and time range (requires `roles/logging.viewer` on `engen-run-core` in `infra/terraform/iam.tf`).
  - **Local adapter (`MemoryLoggingAdapter`):** In-memory ring buffer for local Docker / dev environments.

## Best Practices
- **PII & Secret Redaction:** Never log `Authorization` headers, cookies, `INTERNAL_SERVICE_SECRET`, OAuth tokens, or raw email/password payloads.
- **Request Correlation:** Propagate `x-request-id` / Cloud Trace context across `website` → `core` → `compile`/`judge` so a single user action can be traced end-to-end.

## Acceptance Criteria
- [ ] `LoggingPort` interface + `GcpLoggingAdapter` / `MemoryLoggingAdapter` (and verify no secrets/private data are logged across services).
- [ ] `roles/logging.viewer` granted to `engen-run-core` in `infra/terraform/iam.tf`.
- [ ] `GET /admin/logs` endpoint in `services/core` (service-admin only) with service, severity, and search filters.
- [ ] Logs tab/section in `website/src/app/(app)/admin/page.tsx` with severity badges, filters, and expandable stack/context.
- [ ] Unit/route tests for redaction and `GET /admin/logs` RBAC.
