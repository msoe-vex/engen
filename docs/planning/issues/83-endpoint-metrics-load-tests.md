# Per-endpoint latency metrics and expanded load tests

Issue: https://github.com/msoe-vex/engen/issues/83

## Plan

1. Record request count and latency by method and route template in Core, avoiding identifiers in metric labels.
2. Show per-endpoint latency in the admin dashboard and preserve existing metrics.
3. Expand k6 coverage with safe, configurable read scenarios and document how to run them.
4. Add tests and update the API and operational documentation.

## Acceptance criteria

- Administrators can inspect request counts and latency by endpoint.
- The load test covers more than health and reports endpoint-specific results.
- Automated tests cover the metrics changes and relevant documentation is current.
