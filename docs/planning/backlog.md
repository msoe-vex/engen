# Backlog

1:1 index of open GitHub issues (`msoe-vex/engen`), grouped and ordered by priority. Full details live in [`docs/planning/issues/`](./issues/). Closed **not planned** issues live in a separate section at the bottom (report kept; no active work).

> **Guiding Principle: Consolidate & Simplify.** Eliminate duplicated, bloated, or one-off logic across the codebase — prefer shared helpers, central managers, and single sources of truth.

## P0 — Critical Bug Fixes & Core Correctness
| Issue | Title | Details |
| --- | --- | --- |
| [#102](https://github.com/msoe-vex/engen/issues/102) | Stop Core route tests from calling Pub/Sub without credentials | [102-core-tests-pubsub-adc.md](./issues/102-core-tests-pubsub-adc.md) |

## P1 — Consolidation, Simplification & Data Integrity
| Issue | Title | Details |
| --- | --- | --- |
| [#93](https://github.com/msoe-vex/engen/issues/93) | Audit delayed callbacks and replace timing workarounds | [93-audit-delayed-callbacks.md](./issues/93-audit-delayed-callbacks.md) |
| [#96](https://github.com/msoe-vex/engen/issues/96) | Migrate job delivery to Cloud Tasks and HTTP-only workers | [96-cloud-tasks-http-workers.md](./issues/96-cloud-tasks-http-workers.md) |
| [#98](https://github.com/msoe-vex/engen/issues/98) | Drop the slow font byte comparison from the compile template test | [98-slow-compile-template-font-test.md](./issues/98-slow-compile-template-font-test.md) |
| [#99](https://github.com/msoe-vex/engen/issues/99) | Document local Python setup for judge tests in npm run ci | [99-document-local-judge-python-ci.md](./issues/99-document-local-judge-python-ci.md) |
| [#100](https://github.com/msoe-vex/engen/issues/100) | Remove the compile-pdf job from GitHub CI | [100-remove-compile-pdf-ci.md](./issues/100-remove-compile-pdf-ci.md) |
| [#101](https://github.com/msoe-vex/engen/issues/101) | Use uv and Python 3.12 for local judge tests | [101-uv-python-312-judge-tests.md](./issues/101-uv-python-312-judge-tests.md) |

## P2 — Security, RBAC & Compliance
| Issue | Title | Details |
| --- | --- | --- |

## P3 — Frontend Polish, Mobile & Standardized UX
| Issue | Title | Details |
| --- | --- | --- |

## P4 — Compiler & Editing Enhancements
| Issue | Title | Details |
| --- | --- | --- |
| [#24](https://github.com/msoe-vex/engen/issues/24) | Tables look horrible in compiled notebooks | [24-tables-in-compiled-notebooks.md](./issues/24-tables-in-compiled-notebooks.md) |
| [#26](https://github.com/msoe-vex/engen/issues/26) | Switch LaTeX engine to LuaLaTeX | [26-switch-to-lualatex.md](./issues/26-switch-to-lualatex.md) |
| [#27](https://github.com/msoe-vex/engen/issues/27) | Entry Tagging & Conditional Notebook Generation | [27-entry-tagging.md](./issues/27-entry-tagging.md) |
| [#49](https://github.com/msoe-vex/engen/issues/49) | Offline editing & collab desync support | [49-offline-editing-collab-desync-support.md](./issues/49-offline-editing-collab-desync-support.md) |

## P5 — Integrations & New Services
| Issue | Title | Details |
| --- | --- | --- |
| [#54](https://github.com/msoe-vex/engen/issues/54) | Custom Report Issue modal | [54-custom-report-issue-modal.md](./issues/54-custom-report-issue-modal.md) |
| [#36](https://github.com/msoe-vex/engen/issues/36) | Add dedicated backup import/export worker | [36-add-dedicated-services-backup-pub-sub-worker.md](./issues/36-add-dedicated-services-backup-pub-sub-worker.md) |
| [#51](https://github.com/msoe-vex/engen/issues/51) | Competition / Scouting tab | [51-competition-scouting-tab.md](./issues/51-competition-scouting-tab.md) |
| [#52](https://github.com/msoe-vex/engen/issues/52) | Discord integration for automatic entries | [52-discord-integration-for-automatic-entries.md](./issues/52-discord-integration-for-automatic-entries.md) |
| [#53](https://github.com/msoe-vex/engen/issues/53) | Main website integration (msoevex.com) | [53-main-website-integration-msoevex-com.md](./issues/53-main-website-integration-msoevex-com.md) |
| [#45](https://github.com/msoe-vex/engen/issues/45) | Update About page | [45-update-about-page.md](./issues/45-update-about-page.md) |
