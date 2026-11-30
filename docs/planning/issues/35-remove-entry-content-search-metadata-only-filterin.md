# #35 — Remove entry content search (metadata-only filtering)

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/35
- **Status:** Open

## Details
Keep filtering scoped to already-loaded metadata (`title`, `authors`, `phase`, `date`) to avoid N+1 storage reads, and record as a feature decision in `docs/`.
