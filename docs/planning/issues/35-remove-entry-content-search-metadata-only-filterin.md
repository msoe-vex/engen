# #35 — Remove entry content search (metadata-only filtering)

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/35
- **Priority:** P1
- **Status:** Open
- **Implementation order:** 1 of 5 (do first)

## Guiding Principle
Consolidate & Simplify — drop the TipTap body N+1 search path; explorer filtering stays on already-loaded entry metadata.

## Scope
- **Delete content search outright** — no stub, no `includeBody` branch, no server body scan for search.
- Client: stop requesting body hits (`NotebookEntryList` debounce → drop `includeBody: true` / `bodyHitIds`).
- Server: remove `GET …/entry/search` body branch **and** the search route itself if nothing else needs it after the client change.
- Client API: remove or stop using `cloudApi.searchEntries` / `includeBody` query flag.
- Docs: `docs/reference/api-contracts.md` and any help copy that implies content/body search; record a short feature decision under `docs/` (architecture decision or FR note): product = metadata-only filter; full-text body search out of scope.

## Decisions (locked 2026-11-30)
- Content search: **delete outright** (no meta-only API stub retained).
- Work on **`microservices`** directly; no feature branches.
- P1 sequence: **#35 → #34 → #33 → #42 → #41**.

## Implementation notes
| Layer | Path | Action |
| --- | --- | --- |
| Core | `services/core/src/routes/entries.ts` (`GET …/entry/search`) | Delete route (or body branch + entire route if unused). |
| Client API | `website/src/lib/api/api.ts` (`cloudApi.searchEntries`) | Remove or unused after UI drop. |
| UI | `NotebookEntryList.tsx` | Keep local filter on title/authors/phase/date; remove debounce that calls search with `includeBody: true` and `bodyHitIds`. |
| Docs | api-contracts, help if any | Match code; note metadata-only. |

Explorer local metadata filtering already works without the body path.

## Acceptance criteria
- [ ] Explorer filtering uses loaded metadata only; no TipTap body N+1 from search.
- [ ] `includeBody` / content-search route and client callers removed (not stubbed).
- [ ] Feature decision recorded under `docs/`; `api-contracts.md` (and related help) match.
- [ ] Tests updated/removed for deleted search behavior; lint/typecheck/tests green.
