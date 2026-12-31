# Runbook: Job dispatch cutover (Pub/Sub → Cloud Tasks)

Status: planned. Production still uses `JOB_DISPATCH=pubsub`. Do not change the default, delete Pub/Sub topics, or supersede [ADR-008](../../architecture/decisions/ADR-008-job-dispatch-evolution.md) until this procedure has been executed and verified. Tracking: [#96](../../planning/issues/96-cloud-tasks-http-workers.md).

HTTP receivers already exist on compile, judge, and backup. Compose uses `JOB_DISPATCH=http`. Production `JOB_DISPATCH=tasks` is wired but unverified. The `JOB_DISPATCH` GitHub environment variable selects the path on each deploy and defaults to `pubsub`. Rerun `infra/terraform/bootstrap-gcp.sh <project> <owner/repo>` once per project to grant the new deploy roles. Start in `dev`.

## Preconditions

1. Compile, judge, and backup expose authenticated `POST /internal/jobs/run` and claim Core leases.
2. Core outbox, lease checks, BYOK credential fetch, and exhausted-delivery failure are deployed.
3. Cloud Tasks queues exist for compile, judge, and backup, with worker-specific concurrency, retry/backoff, and deadlines aligned to Cloud Run request timeout and the 10-minute lease.
4. Tasks use HTTPS worker origins, OIDC audience `engen-cloud-tasks`, and a least-privilege invoker identity. Worker URLs must not carry credentials. Terraform supplies each worker's deterministic Cloud Run URL.
5. Worker `INTERNAL_SERVICE_SECRET` matches Core. Judge BYOK keys stay in the Core credential store, never in task names, job docs, or logs.
6. Monitoring covers Core job failures, outbox exhaustion, worker 409/503 on `/internal/jobs/run`, Cloud Tasks queue depth, and lease expiry.
7. Inventory queued and running Pub/Sub jobs. Freeze new compiles/judges if a drain window is required.

## Cutover

1. Deploy HTTP-capable workers and Core with `JOB_DISPATCH` still `pubsub`.
2. Confirm receivers reject unauthenticated envelopes and that Pub/Sub jobs still complete.
3. Set the `JOB_DISPATCH` environment variable to `tasks` and rerun the deploy once queues, IAM, and deadlines are in place. This also creates the reconcile scheduler.
4. Run one compile, one judge, and one backup export/import. Confirm leases, terminal job status, and that a duplicate delivery does not republish output.
5. Confirm a failed delivery retries and that 20 exhausted queued attempts fail the job.
6. Keep Pub/Sub topics, subscriptions, and worker `/pubsub` receivers until no remaining consumer needs them.

## Rollback

1. Set the `JOB_DISPATCH` environment variable to `pubsub` and rerun the deploy.
2. Leave HTTP receivers in place; they are unused while Pub/Sub remains the wake path for compile and judge.
3. Backup export/import return 503 on Pub/Sub; the website falls back to the existing client ZIP, including legacy import.
4. Do not roll back by deleting Cloud Tasks queues until in-flight tasks have drained or been cancelled.
5. Re-check queued jobs and single-flight locks so a job is not left running without a wake path.

## After verified cutover

Remove unused Pub/Sub worker clients, the Core Pub/Sub adapter, and topics only when no remaining consumer needs them. Then supersede ADR-008 and update architecture, contracts, deployment, and ops docs. Issues stay open until that review lands.
