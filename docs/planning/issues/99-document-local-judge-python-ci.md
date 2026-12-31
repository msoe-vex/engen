# #99 — Document local Python setup for judge tests in npm run ci

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/99
- **Status:** Open
- **Priority:** P1

## Problem

`npm run ci` runs judge unit tests with host `python3`. Those tests import the judge app, which needs `services/judge/requirements.txt`. GitHub Actions installs those packages before `npm run ci`. Local docs currently mention Node and Docker only, so a machine without the judge packages fails with `ModuleNotFoundError: No module named 'httpx'`.

## Target

Document the local Python setup in `docs/guides/local-development.md`. The current setup uses `uv` and Python 3.12; see [#101](https://github.com/msoe-vex/engen/issues/101). Note that GitHub Actions installs the same requirements onto setup-python and does not use a virtualenv.

## Acceptance criteria

- Local development docs list the judge test install steps required before `npm run ci`.
- The docs say GitHub Actions installs the judge requirements and does not create a `.venv`.
