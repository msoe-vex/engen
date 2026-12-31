# Contributing to docs

## Agent & PR Workflow

For any non-trivial feature or architecture change:
1. **Plan first:** Outline a short plan of action (files to touch, API/schema impact, and which docs need updates).
2. **Implement & verify:** Build and run tests for affected workspaces.
3. **Update docs:** Update the matching docs below before finishing so docs stay 1:1 with shipped code.

## Where to write

| Change type | Update |
| --- | --- |
| User-visible behavior | Matching `specs/features/FR-*.md` (acceptance criteria) |
| Security / privacy / reliability bar | Matching `specs/quality/NFR-*.md` |
| Irreversible technical choice | New ADR under `architecture/decisions/` |
| Service topology / how systems talk | `architecture/diagrams.md` (+ short pointer in `overview.md`) |
| HTTP / WSS / Firestore / env contracts | `reference/api-contracts.md`, `reference/schema.md`, or `reference/env-vars.md` |
| How to run / deploy | `guides/` |
| Incidents & runbooks | `ops/runbooks/` |
| Legal (Privacy / TOS) | `website/public/content/legal/` (linked from `docs/legal/`) |

## IDs

- Feature IDs (`FR-auth`, `FR-entries-collab`, …) are **stable**. Prefer deprecate + new ID over rename.
- Status on FR/NFR: `current` | `partial` | `planned`. `current` must match shipped code.

## PR checklist

- [ ] FR acceptance criteria still accurate (or updated)
- [ ] API/schema/env-vars updated if contracts changed
- [ ] ADR added if a new non-goal or platform choice landed
- [ ] No second copy of the same fact across `specs/` and `architecture/`

Always create or update test cases to verify every new feature and bug fix.

Before removing any completed item from `docs/planning/backlog.md` (and before closing its GitHub issue), document the implemented feature, bug fix, or architectural decision in the appropriate `docs/` section.

## GitHub Workflow

1. **Create or pick a GitHub issue first** (using `gh` CLI or the GitHub MCP server if available) and ensure it is tracked in `docs/planning/backlog.md`.
2. **Create a new branch** for every feature, bug fix, or refactor (`git checkout -b feat/...` or `fix/...`) — avoid committing directly to `main`.
3. **Add or update test cases** to verify every new feature and bug fix.
4. **Document your changes** in the appropriate `docs/` section, and remove the item from `docs/planning/backlog.md` right before closing the GitHub issue.
5. **Verify locally** (`npm run ci` / lint, typecheck, and tests pass). Judge tests need the `uv` setup in [local development](docs/guides/local-development.md).
6. **Open a Pull Request** referencing the issue with a clear summary of the changes and test results.
