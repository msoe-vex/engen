# #73 — Validate Core API requests with Fastify schemas

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/73
- **Priority:** P2
- **Status:** Open — **design locks documented** (Codex empty-body rules). **Do not implement in this docs step.**

## Goal

Replace ad-hoc Zod `parseBody` / cast-style request validation with Fastify route schemas so Core validates inputs consistently, while preserving authorization and binary upload behavior. Cover malformed requests with tests and update API security documentation.

## Design lock — empty vs optional body (Codex, 2026-12-04)

Accept an empty body **or** a body with options only when **both forms have a clear meaning for the same action**.

| Rule | Guidance | Example |
| --- | --- | --- |
| Empty **or** options OK | Same action; body only supplies optional fields | Create blank rubric with no body; optional body supplies `name` / initial `matrix` |
| Empty body only | Action has no options | Restore entry / restore rubric / restore trash item |
| Body required | Action needs information | Create comment (`body` text required) |
| Do **not** | Support both forms merely by habit | Avoid `body ?? {}` “habit” when empty is meaningless or when fields are actually required |

These rules are **acceptance / design constraints** for the Fastify schema migration. Each route schema must declare one of: no body, empty-object-only, optional-fields object, or required-fields object.

## Current validation inventory (survey)

**Source tip surveyed:** `feat/p3-remaining-issues` @ `ab0b4af` (and equivalent Core layout on `main` where routes already exist). Fastify is used as the HTTP server; **no route currently declares Fastify JSON Schema `schema.body`**. Validation is a mix of:

1. **Zod via `parseBody`** in `services/core/src/http/validate.ts` — `safeParse(body ?? {})` (empty body coerced to `{}`).
2. **Manual casts** — `request.body as …` / `(request.body \|\| {}) as …` with ad-hoc field checks.
3. **Binary / stream bodies** — uploads (assets, rubrics, compile snapshots) must remain outside JSON schemas.

### Empty vs optional vs required (representative)

| Route / action | Validation today | Empty body? | Optional fields body? | Required body? | Habit vs intentional |
| --- | --- | --- | --- | --- | --- |
| `POST …/entries` (create entry) | Zod `entryCreateSchema` via `parseBody` | Effectively yes (`?? {}`) | Yes (title, authors, … all optional) | No | **Intentional-ish** — blank entry is meaningful; keep empty **or** options |
| `POST …/entry/:id/restore` | No body read | Yes (ignored) | N/A | No | **Intentional** — empty only |
| `POST …/rubric/:id/restore` | No body read | Yes | N/A | No | **Intentional** — empty only |
| `POST …/exports/:id/restore` | No body read | Yes | N/A | No | **Intentional** — empty only |
| `POST …/entry/:id/comments` | Manual cast; `body` text required | No (400 `body required`) | Partial (`anchorQuote`, `mentionedUids`) | Yes (`body`) | **Intentional** — require body |
| `POST …/rubric/custom` | `(request.body \|\| {})`; defaults name/matrix | Yes | Yes (`name`, `matrix`) | No | **Intentional** — blank rubric OK; matches Codex example |
| `POST …/invites` | Zod `inviteCreateSchema` | Yes (`?? {}`) | Yes (email/role/expiry optional) | Soft | Borderline — empty invite is allowed; confirm product meaning |
| `POST …/secondary-emails` | Zod requires `email` | No | No | Yes | **Intentional** — require body |
| `POST …/secondary-emails/verify` | Zod requires `token` | No | No | Yes | **Intentional** — require body |
| `PATCH /users/me` | Cast / optional prefs | Yes | Yes | No | Optional patch — empty = no-op; confirm whether empty should 400 |
| `POST /ai/complete` & internal AI | Cast `(body \|\| {})` | Effectively yes | Partial | Needs fields for useful call | **Habit risk** — tighten when schemas land |
| Asset / export / rubric **uploads** | Stream / raw body | N/A (binary) | N/A | Content-Type + bytes | Keep out of JSON body schemas |

**Habit pattern to eliminate:** `parseBody(..., body ?? {})` and `(request.body \|\| {}) as T` on routes that should either reject missing JSON or declare an explicit empty-object schema — not “optional by accident.”

## Migration constraints (non-goals for wrong turns)

- Preserve auth (`requireAuth` / internal secret) and ACL checks; schemas do not replace authorization.
- Preserve binary upload routes (multipart/raw) without forcing JSON Schema on streams.
- Prefer one validation path (Fastify schemas) over Zod-in-handler + Fastify dual validation.
- Tests: malformed JSON, wrong types, missing required fields, and **explicit empty-body** cases per the table above.
- Update `docs/ops/security-route-checklist.md` / API security docs when schemas land.

## Acceptance criteria (when implementing later)

- [ ] Core JSON routes use Fastify `schema` (body/params/query as applicable); Zod `parseBody` removed or limited to non-HTTP helpers.
- [ ] Each migrated route documents empty / optional / required body choice per Codex rules (no habit dual-forms).
- [ ] Binary uploads unchanged in behavior.
- [ ] Tests cover malformed requests + empty-body matrix for create/restore/comment-style routes.
- [ ] Security / API docs updated.

## Out of scope (this docs step)

No application or infra code changes. No dependency changes.
