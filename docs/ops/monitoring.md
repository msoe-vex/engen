# Monitoring

Status: baseline (expand with production exporters as needed).

## Health endpoints

| Service | Check |
| --- | --- |
| Core | `GET /health` |
| Agents | `GET /health` |
| Collab | process up + WSS accept (no public HTTP health required) |
| Website | HTTP 200 on `/` (auth chrome) |

## Admin metrics

Core `GET /admin/metrics` is restricted to service administrators. It returns aggregate counters and, for each observed method and route template, request count, average latency, and maximum latency. Endpoint metrics are in memory for the serving Core instance and reset on restart; they are not combined across Cloud Run instances. Unmatched paths are grouped as `<unmatched>` to avoid recording identifiers. Streaming requests are measured when they close. Aggregate counters are persisted periodically on a best-effort basis and are not a reliable cross-instance total.

## What to watch

- Auth failures spike (401/403 on Core)
- Collab flush errors / backlog (Core `/internal/collab/flush`)
- GCS signed URL / upload failures
- Compile job failures / worker health (Compose/Cloud Run `compile`; Core job docs + SSE)
- HTTP/Tasks outbox rows that stay due, exhausted delivery failures, and worker `/internal/jobs/run` 409/503 responses

## Runbooks

[runbooks/](./runbooks/), including [job dispatch cutover](./runbooks/job-dispatch-cutover.md)
