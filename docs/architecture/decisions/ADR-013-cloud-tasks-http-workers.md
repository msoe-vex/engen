# ADR-013: Job dispatch via Cloud Tasks and HTTP workers

Status: accepted  
Date: 2026-12  
Supersedes: [ADR-008](./ADR-008-job-dispatch-evolution.md)  
Related: [ADR-006](./ADR-006-compile-job.md), [ADR-007](./ADR-007-python-langgraph-judge.md), [#96](https://github.com/msoe-vex/engen/issues/96)

## Context

Pub/Sub wake mixed local pull subscribers with production push, could not carry backup jobs, and left workers with a second `/pubsub` receiver. Compile, judge, and backup now share one HTTP job contract. Production compile, judge, and backup succeeded on Cloud Tasks.

## Decision

1. **Workers are HTTP-only.** Compile, judge, and backup accept `POST /internal/jobs/run` with `{ version, jobId, orgId, notebookId, type }`. They fetch payloads from Core and do not run Pub/Sub clients.
2. **`JobDispatchPort` modes** are `tasks` (deploy default), `http` (Compose), and `none` (tests). Unset Core `JOB_DISPATCH` defaults to `tasks`.
3. **Production delivery** uses Cloud Tasks queues `compile`, `judge`, and `backup`, OIDC audience `engen-cloud-tasks`, and the transactional outbox. Cloud Scheduler reconciles due outbox rows every minute.
4. **Terminal failure** is Core outbox exhaustion after 20 queued attempts, plus lease expiry recovery. Pub/Sub topics, dead-letter subscriptions, and `POST /internal/jobs/dead-letter` are removed.
5. **Rollback** is a revert of the Cloud Tasks deploy. There is no Pub/Sub `JOB_DISPATCH` override.

## Consequences

- [async-jobs.md](../async-jobs.md) is the living map.
- Leftover Pub/Sub topics, subscriptions, and the `engen-pubsub-push` service account were destroyed in production. See the [job dispatch runbook](../../ops/runbooks/job-dispatch-cutover.md) for the scheduler state move ([#107](https://github.com/msoe-vex/engen/issues/107)).
- Backup import and export require dispatch ([ADR-002](./ADR-002-zip-lww-backup.md)).

## Alternatives considered

- Keep Pub/Sub as a rollback path — rejected after verified Cloud Tasks compile, judge, and backup.
- HTTP Core→worker wake in production — rejected; Cloud Tasks provides durable retry and OIDC.
