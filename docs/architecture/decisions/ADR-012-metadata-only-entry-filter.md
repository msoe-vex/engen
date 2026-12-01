# ADR-012: Metadata-only entry explorer filtering

Status: accepted  
Date: 2026-11-30

Related: [FR-explorer](../../specs/features/FR-explorer.md), [api-contracts](../../reference/api-contracts.md)

## Context

The explorer once offered optional TipTap body search via `GET …/entry/search?includeBody=1`, which scanned up to 80 TipTap JSON objects per query (N+1 storage reads). Client-side filtering on already-loaded entry metadata (title, authors, phase, date) already covered the common case.

## Decision

- **Product:** Explorer filtering is **metadata-only** on the client from the loaded entries map.
- **Full-text TipTap body search is out of scope** (cost/latency); do not reintroduce a server body-scan search route without a new ADR.
- Remove `GET …/entry/search`, `includeBody`, and `cloudApi.searchEntries` entirely (no stub).

## Consequences

- Users cannot find entries by prose inside the body via the explorer search box.
- Filtering stays fast and scales with notebook size without storage fan-out on each keystroke.
