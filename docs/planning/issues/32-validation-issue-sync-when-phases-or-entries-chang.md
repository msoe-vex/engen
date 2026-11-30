# #32 — Validation issue sync when phases or entries change

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/32
- **Status:** Open

## Details
Resync validation issues only when necessary: entry changed -> that entry; phase reordered or added to non-empty list -> no resync; phase 0->N or removed -> resync all entries.
