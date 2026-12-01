# #34 — Remove BusyTeX and simplify notebook submodule

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/34
- **Priority:** P1
- **Status:** Open
- **Implementation order:** 2 of 5 (after #35)

## Guiding Principle
Consolidate & Simplify — one compile path (server XeLaTeX / Compose `compile`); drop the untested in-browser BusyTeX escape surface.

## Scope
- **Hard cut / strip ALL BusyTeX**, including `NEXT_PUBLIC_ALLOW_BUSYTEX_COMPILE` and related UI, deps, scripts, routes, static assets, GCS helpers, and docs.
- Leave the `notebook/` submodule in the repo; **reduce reliance** so only the **compile worker** (and its intentional template bundling path) depends on it — remove BusyTeX-oriented comments/branches in `bundle-template.ts` and docs that treat WASM TeX Live as supported.
- Production compile remains Compose / Cloud Run `compile` (XeLaTeX jobs) only.

## Decisions (locked 2026-11-30)
- BusyTeX: **hard cut**; can re-add properly later if needed.
- Strip **all**, including `NEXT_PUBLIC_ALLOW_BUSYTEX_COMPILE` and related docs/routes/assets.
- Leave `notebook/` submodule; only compile worker / template path should depend on it.
- Work on **`microservices`** directly; no feature branches.
- P1 sequence: **#35 → #34 → #33 → #42 → #41**.

## Implementation notes
| Kind | Paths | Action |
| --- | --- | --- |
| Runtime | `website/src/lib/latex/busytex.ts`, `website/src/lib/export/compileCloudNotebook.ts`, `runBusyTexEscape()` in `CloudNotebookCompiler.tsx` | Delete / remove call sites. |
| Dep / scripts | `texlyre-busytex`, `download:busytex`, `website/scripts/download-busytex.ts`, `infra/scripts/upload-busytex-assets.ts` | Remove. |
| Proxy / static | `website/next.config.ts` `/busytex` rewrite; Core `GET /static/busytex/*`; `packages/shared` `gcsKeys.busytex` | Remove dead code (prefer delete over leaving historical-only keys). |
| Submodule | repo-root `notebook/` | Keep; clear BusyTeX-specific guidance; ensure website does not depend on it beyond what compile/template bundling needs. |
| Docs | ADR-006, FR-compile, NFR-performance, env-vars, api-contracts, incident-compile, help `compiler.md`, monitoring | State compile = server XeLaTeX only; remove BusyTeX env & ops. |

Local/CI smoke must use Compose/`compile` only — document that escape hatch is gone.

## Acceptance criteria
- [ ] No `texlyre-busytex` / `busytex.ts` / `compileCloudNotebook` / `runBusyTexEscape` / `NEXT_PUBLIC_ALLOW_BUSYTEX_COMPILE` in product path.
- [ ] Static BusyTeX routes, download/upload scripts, rewrites, and docs removed (not soft-deprecated).
- [ ] `notebook/` remains template source for server compile; BusyTeX-specific guidance gone; non-compile website reliance reduced.
- [ ] Local + CI smoke: compile via Compose/server job only; lint/typecheck/tests green.
