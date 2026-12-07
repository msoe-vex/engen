# #73 — Validate Core API requests with Fastify schemas

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/73
- **Priority:** P2
- **Status:** Implemented; awaiting closure review.

## Plan

- Inventory public, authenticated, internal, JSON, query, path, and binary request boundaries and existing behavior.
- Replace Zod parsing with Fastify JSON Schema validation and add schemas for each structured request, preserving authorization, upload limits, and compatible defaults.
- Test valid and malformed requests, migration compatibility, and route coverage; update API and security documentation and remove Zod when unused.

## Progress

The five former Zod handlers now use Fastify schemas and Zod has been removed. Structured bodies and query strings read by Core routes have schemas, route parameters have shared bounds with specialized nested metadata paths, and raw uploads are checked separately. Mutating routes with no body schema reject nonempty bodies, with explicit exceptions for the six raw upload routes; an absent body and `{}` both represent no options. Entry, notebook, and invite creation, custom-rubric creation, profile bootstrap, saved-export creation, and rubric normalization deliberately allow omitted bodies with defaults; AI completion, notebook job creation, judging, comments, and other operations requiring input reject missing fields. Fastify does not coerce JSON input types; invite expiration and older Judge level-point strings retain explicit normalization. Worker authentication runs before schema validation, malformed dead-letter messages are acknowledged, and an internal notification authorization fall-through was fixed. Streaming uploads now enforce `BODY_LIMIT_BYTES` even without a Content-Length header, including the stricter rubric limit. Validation coverage, malformed and valid requests, empty-body cases, worker callbacks, CORS, and upload limits are covered by tests.

The schema coverage test uses TypeScript's parser, so TypeScript is declared in Core's own development dependencies for standalone `npm --prefix services/core ci` installs as well as the monorepo workspace.

## Acceptance and review

- [x] Core uses Fastify schemas for structured request inputs; Zod request parsing has been removed.
- [x] The shared no-options rule, optional defaults, required inputs, and binary exceptions are documented in [API contracts](../../reference/api-contracts.md); schemas and the shared route hook define the details in code.
- [x] The [per-route request-body inventory](../../reference/core-request-bodies.md) records no-options, optional JSON, required JSON, binary, and dead-letter exceptions.
- [x] Raw uploads remain streaming routes with explicit size checks. These checks now enforce the configured limit on chunked requests too, so this intentionally tightens prior behavior.
- [x] Tests cover malformed inputs and representative create, restore, and comment body cases; security and API documentation is updated.
