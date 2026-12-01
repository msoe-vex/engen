---
name: issue-backlog-workflow
description: Docs-oriented engineering workflow for managing a 1:1 GitHub-issue-backed backlog in docs/planning/, keeping docs/ in sync with every change, enforcing priority labels (P0-P5), and branching/testing cleanly.
---

# Docs-Oriented Issue & Backlog Workflow

Use this workflow for planning, implementing, documenting, and closing work in repositories using a root `docs/` structure. **Documentation is the source of truth** — every feature, bug fix, or architectural decision must be reflected in `docs/`.

## Overall `docs/` Structure

```text
docs/
  README.md             # Audience-oriented documentation map
  architecture/         # System overview, diagrams, ADRs/decisions
  reference/            # API contracts, schemas, data models
  guides/               # Local development, setup, and operational guides
  specs/                # Product requirements & non-functional specs
  legal/                # Terms, privacy, compliance docs
  planning/
    backlog.md          # 1:1 index of open GitHub issues, grouped by priority (P0-P5)
    issues/
      <num>-<slug>.md   # Detailed spec, context, and acceptance criteria per issue
```

## Starting Work

1. **Pick or create a GitHub issue first** (via `gh` CLI or GitHub MCP server if available):
   - Assign a priority label (`P0`–`P5`).
   - Create `docs/planning/issues/<num>-<slug>.md` with full context and acceptance criteria.
   - Add the issue row under the matching priority section in `docs/planning/backlog.md`.
2. **Create a new branch** (`git checkout -b feat/...` or `fix/...`) — avoid committing directly to `main`.
3. **Follow the guiding principle:** Consolidate & Simplify — eliminate duplicated, bloated, or one-off logic; prefer shared helpers and single sources of truth.

## Completing Work

1. **Add or update test cases** to verify every new feature and bug fix.
2. **Verify locally** (lint, typecheck, and tests pass).
3. **Update `docs/` when implementing changes:**
   - Update the matching sections in `docs/architecture/`, `docs/reference/`, `docs/guides/`, `docs/specs/`, or `docs/legal/` *before* removing the item from the backlog.
4. **Clean up the backlog & close the issue:**
   - Remove the completed row from `docs/planning/backlog.md` (and remove or archive `docs/planning/issues/<num>-<slug>.md`).
   - Open a Pull Request referencing the issue (`Closes #<num>`) or close the GitHub issue after merging.
