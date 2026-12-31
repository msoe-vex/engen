# #100 — Remove the compile-pdf job from GitHub CI

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/100
- **Status:** Open
- **Priority:** P1

## Problem

The `compile-pdf` GitHub Actions job builds the TeX compile image and runs LuaLaTeX on every pull request to `main` or `dev`. That image build is the long pole of CI and is expensive to repeat when the change does not touch compile.

## Target

Remove the `compile-pdf` job from `.github/workflows/ci.yml`. Keep the PDF smoke fixture and the offline backup rebuild test so they can still be run by hand. Document that GitHub CI no longer builds a PDF.

## Acceptance criteria

- Pull request CI runs only the `verify` job.
- `services/compile/tests/pdfSmoke.ts` and the `RUN_BACKUP_PDF_SMOKE=1` backup rebuild remain available for manual runs.
- Docs say GitHub CI does not run the PDF smoke or offline LaTeX rebuild.
