# #33 — Consolidate metadata edits, deletes, and cascade helpers

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/33
- **Status:** Open

## Details
Audit all one-off metadata edits (`website` + `services/core`), route through shared helpers/central managers, ensure cascading deletes (e.g. user deletion cleaning up org memberships/alumni), ensure invite acceptance never resets existing member fields, and enforce secondary email uniqueness.
