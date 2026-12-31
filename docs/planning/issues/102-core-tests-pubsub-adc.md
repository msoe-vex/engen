# #102 — Stop Core route tests from calling Pub/Sub without credentials

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/102
- **Status:** Open
- **Priority:** P0

## Problem

GitHub `verify` fails even though all Core tests pass. `tests/routes.test.ts` posts compile jobs through the default `JOB_DISPATCH=pubsub` adapter. Without Application Default Credentials, Pub/Sub auth leaves two unhandled rejections: `Could not load the default credentials`. Local runs hide this when `gcloud` ADC is present.

## Target

Run Core tests with `JOB_DISPATCH=none` so route tests do not construct a Pub/Sub client. Compile requests in those tests should return 503.

## Acceptance criteria

- Core tests set `JOB_DISPATCH=none`.
- `tests/routes.test.ts` passes with no Google credentials and no unhandled rejections.
- GitHub `verify` can finish the Core suite without ADC.
