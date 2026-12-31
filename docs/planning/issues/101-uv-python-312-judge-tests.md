# #101 — Use uv and Python 3.12 for local judge tests

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/101
- **Status:** Open
- **Priority:** P1

## Problem

Local `npm run ci` runs judge tests with host `python3`. This machine has Python 3.14, the pinned judge requirements need 3.12 wheels, and activating the wrong `.venv` still leaves `python3` on the system interpreter.

## Target

Use `uv` to install Python 3.12 and a repository-root `.venv` with `services/judge/requirements.txt`. `scripts/ci/check.sh` should run judge tests with `.venv/bin/python3` when that interpreter exists, so activation is unnecessary. GitHub Actions can keep setup-python 3.12.

## Acceptance criteria

- Local docs tell developers to install judge test deps with `uv` and Python 3.12.
- `npm run ci` uses `.venv/bin/python3` when present.
- Judge unit tests pass locally with that environment.
