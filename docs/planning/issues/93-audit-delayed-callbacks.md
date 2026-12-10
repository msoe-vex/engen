# #93 — Audit delayed callbacks and replace timing workarounds

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/93
- **Status:** Open
- **Priority:** P1

## Goal

Audit delayed callbacks throughout the repository and eliminate delays that merely mask race conditions, missing state transitions, synchronization problems, or other underlying defects. Fix the underlying causes instead of relying on arbitrary timing.

## Scope and approach

- Inventory production uses of `setTimeout`, `setInterval`, delayed promises, scheduled callbacks, and equivalent timing mechanisms across the website, services, and shared packages.
- For each use, identify its purpose and classify it as an intentional delay or a workaround for an underlying issue. Review surrounding callers and lifecycle cleanup, not just the delay duration.
- Replace workaround delays with the appropriate event, state transition, acknowledgement, cancellation, or other root-cause fix. Consolidate duplicated timing logic where appropriate.
- Retain and document genuinely required timing, such as debouncing, backoff, leases, timeouts, user feedback, or animation, when justified; do not remove delays indiscriminately.
- Add targeted regression tests for each changed behavior, including failures, concurrency, cancellation, and cleanup where relevant. Run the affected checks and update the relevant documentation.

## Acceptance criteria

- [ ] The audit covers delayed callback mechanisms across production code and records the disposition of each use or coherent group of uses.
- [ ] Timing workarounds are removed and their underlying problems fixed, with no regressions or silent failures.
- [ ] Intentional delays remain only with a clear reason and appropriate cleanup or cancellation.
- [ ] Changed behavior has meaningful tests, affected checks pass, and relevant documentation is updated.
