# Runbook: Job dispatch (Cloud Tasks)

Status: complete. Deploys use Cloud Tasks. Pub/Sub topics, worker `/pubsub` receivers, and the Core Pub/Sub adapter are removed. [ADR-013](../../architecture/decisions/ADR-013-cloud-tasks-http-workers.md) supersedes ADR-008. Tracking: [#96](../../planning/issues/96-cloud-tasks-http-workers.md).

Compose uses `JOB_DISPATCH=http`. Production compile, judge, and backup succeeded on Cloud Tasks.

## Current path

1. Compile, judge, and backup expose authenticated `POST /internal/jobs/run` and claim Core leases.
2. Core outbox, lease checks, BYOK credential fetch, and exhausted-delivery failure are deployed.
3. Cloud Tasks queues exist for compile, judge, and backup. Cloud Scheduler reconciles due outbox rows every minute.
4. Tasks use HTTPS worker origins, OIDC audience `engen-cloud-tasks`, and a least-privilege invoker identity.
5. Worker `INTERNAL_SERVICE_SECRET` matches Core. Judge BYOK keys stay in the Core credential store.
6. Monitoring covers Core job failures, outbox exhaustion, worker 409/503 on `/internal/jobs/run`, Cloud Tasks queue depth, and lease expiry.

The first production apply after Pub/Sub removal failed in `prep-registry` because dropping `count` from the reconcile scheduler is an implied Terraform move, and the targeted Artifact Registry apply excluded that move ([#107](../../planning/issues/107-production-deploy-scheduler-count-move.md)). Production stayed on the previous Cloud Tasks deploy. The follow-up apply moves `google_cloud_scheduler_job.reconcile_dispatch[0]` to `google_cloud_scheduler_job.reconcile_dispatch`, then destroys leftover Pub/Sub topics, subscriptions, dead-letter routes, and the `engen-pubsub-push` service account. Keep `roles/pubsub.admin` on the deploy identity until that apply succeeds.

## Rollback

1. Revert the Cloud Tasks deploy. There is no Pub/Sub `JOB_DISPATCH` override.
2. Do not delete Cloud Tasks queues until in-flight tasks have drained or been cancelled.
3. Re-check queued jobs and single-flight locks so a job is not left running without a wake path.
4. If dispatch is unavailable, backup export/import return 503 and the website falls back to the existing client ZIP, including legacy import.
