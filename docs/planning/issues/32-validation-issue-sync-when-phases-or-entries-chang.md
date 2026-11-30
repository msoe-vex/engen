# #32 — Validation issue sync when phases or entries change

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/32
- **Priority:** P0
- **Status:** Open

## Problem
Validation issues do not stay in sync automatically when phases or entries change (e.g., adding starter phases when none existed does not flag entries missing a phase until metadata is resaved).

## Resync Rules (Only When Necessary)
- **Entry changed:** Resync validation issues for *that specific entry* only.
- **Phase reordered or added to an existing non-empty list (`N -> N+1`):** No resync needed.
- **Phase added when none existed (`0 -> N`) or phase removed:** Resync all entries.

## Acceptance Criteria
- [ ] Validation issues update automatically following the rules above.
- [ ] Add unit tests covering all phase/entry transition cases.
