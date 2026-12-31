# #98 — Drop the slow font byte comparison from the compile template test

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/98
- **Status:** Open
- **Priority:** P1

## Problem

`services/core/tests/compile-template.test.ts` compares two copies of `Inter-Regular.otf` with Vitest `toEqual`. That font is about 610 KB. The deep equality walk takes several seconds even when idle, and under a full Core suite it can exceed the 15s timeout. Local `npm run ci` failed this way: the test reported 19240ms.

`buildWorkspace` itself takes about 9ms. The timeout is spent in the assertion, not in copying the template.

## Target

Keep the workspace test. Check that the copied font is present and the same size as the template font, without a byte-by-byte `toEqual` of the font buffers.

## Acceptance criteria

- The compile template test still verifies `main.tex`, `notebook.sty`, fonts, and hidden-entry exclusion.
- The test no longer deep-compares the font buffers.
- The test finishes well under the default Vitest timeout on a loaded machine.
