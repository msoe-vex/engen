# ADR-008: Job dispatch via Pub/Sub (JobDispatchPort)

Status: accepted  
Date: 2026-11  
Does **not** replace [ADR-006](./ADR-006-compile-job.md) job protocol.

> **Implementation and planned change:** Compose now uses HTTP dispatch to worker `/internal/jobs/run`. Deploys default to Cloud Tasks. The optional `JOB_DISPATCH` GitHub variable can still select Pub/Sub for rollback. [#96](../../planning/issues/96-cloud-tasks-http-workers.md) will supersede this decision after verified cutover.

## Context

Workers need a wake path that matches local and GCP. HTTP Core→worker POSTs diverged from how we want to operate on Cloud Run and made local testing a different shape.

## Decision

1. **`JobDispatchPort` is Pub/Sub-only** (`JOB_DISPATCH=pubsub` default; `none` for tests).  
2. Core **publishes** `EnqueueJobInput` JSON to per-type topics; workers **pull** subscriptions and run in-process handlers.  
3. Same topic/subscription names locally (emulator) and in GCP.  
4. No HTTP wake fallback; workers expose `GET /health` only for healthchecks.  
5. Cloud Tasks is not used.

## Consequences

- Compose now uses HTTP dispatch and no longer starts the Pub/Sub emulator. Deploys default to Cloud Tasks; Pub/Sub topics and worker `/pubsub` receivers stay until cutover is verified.  
- [async-jobs.md](../async-jobs.md) is the living map.  
- Issue [#96](https://github.com/msoe-vex/engen/issues/96) tracks the planned replacement and deployment migration.

## Alternatives considered

- HTTP wake / dual path — rejected (no local↔prod parity).  
- Cloud Tasks-only — weaker emulator story than Pub/Sub.
