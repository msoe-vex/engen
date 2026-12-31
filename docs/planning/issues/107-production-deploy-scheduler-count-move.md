# #107 — Production deploy fails after scheduler count removal

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/107
- **Status:** Open
- **Priority:** P0

## Problem

Merging [#96](./96-cloud-tasks-http-workers.md) Pub/Sub removal to `main` started the production deploy, but `prep-registry` failed before images were built. Terraform reported `Moved resource instances excluded by targeting` and asked for `-target="google_cloud_scheduler_job.reconcile_dispatch"`. Failed run: https://github.com/msoe-vex/engen/actions/runs/52888997590

Removing `count` from the reconcile scheduler left production state at `google_cloud_scheduler_job.reconcile_dispatch[0]`. Terraform treats that singleton `count` removal as a move to `google_cloud_scheduler_job.reconcile_dispatch`. The deploy workflow then runs `terraform apply -target=google_artifact_registry_repository.repo`, which excludes the moved scheduler and aborts.

Production remains on the previous successful Cloud Tasks deploy. Leftover Pub/Sub resources were not destroyed.

## Acceptance criteria

- `prep-registry` can apply the Artifact Registry target after the scheduler `count` removal.
- The existing scheduler job is preserved; it is not destroyed and recreated.
- A regression test covers the deploy workflow state move and the Terraform `moved` block.
- Docs record the failed apply and the follow-up apply that finishes Pub/Sub cleanup.
