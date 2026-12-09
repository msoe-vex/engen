# Remove unused code and exports

Track [#88](https://github.com/msoe-vex/engen/issues/88) (P1).

## Plan

- Audit the reported unused exports against callers, tests, and current product flows.
- Delete verified unreachable implementations and redundant exports while preserving existing behavior and storage compatibility.
- Update relevant documentation, run type checks, lint, and tests, and record any remaining candidates.

## Acceptance criteria

- Verified unused code and exports are removed without deleting active behavior.
- Affected tests and checks pass, and documentation reflects any changed behavior or architecture.

## Progress

- Removed verified unused UI components, utilities, compiler and job helpers, notebook helpers, and the unused GenAI facade.
- Removed the obsolete direct-to-version compile path and remaining unreachable helpers; internal-only symbols are no longer exported.
- Re-run Knip and the full CI checks before closing this issue.
