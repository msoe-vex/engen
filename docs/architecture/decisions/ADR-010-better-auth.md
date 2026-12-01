# ADR-010: Better Auth & Third-Party Integration Vault

Status: accepted  
Date: 2026-11  
Related: [ADR-001](./ADR-001-gcp-only-sync.md), [ADR-009](./ADR-009-platform-ports.md)

## Context

Platform authentication currently relies on Firebase Auth. While functional for baseline email and Google login, expanding the product to include:
1. Multi-provider social logins (GitHub, Discord, LinkedIn, Google),
2. Persistent, scoped OAuth 2.0 access tokens for third-party integrations (e.g. GitHub backups, Discord message readers via MCP, pull request entry generators), and
3. Native account linking (connecting GitHub and Discord to a primary profile)

presents significant friction with Firebase Auth:
- Firebase Auth does not store or refresh downstream provider OAuth tokens in the application database after initial authentication.
- Adding non-standard providers (Discord, LinkedIn) requires custom OIDC identity provider setups and higher-tier vendor plans.
- Vendor lock-in prevents self-hosting or straightforward local-first testing without the Firebase Auth emulator.

## Decision

1. **Adopt Better Auth for web authentication**:
   - Next.js acts as the auth authority using Better Auth handlers under `/api/auth/[...all]`.
   - Providers supported: GitHub, Discord, Google, LinkedIn, and Email/Password.
   - Built-in social account linking allows users to bind GitHub and Discord to their account.
2. **Use opaque Better Auth session tokens with short Core TTL cache**:
   - Clients send the opaque `session.token` as `Authorization: Bearer <token>`.
   - Fastify Core verifies tokens via `BetterAuthAdapter` implementing `AuthPort` ([ADR-009](./ADR-009-platform-ports.md)), backed by `DocumentStore` (`session/{id}`, `user/{uid}`, `profile/{uid}`) with a 30s in-memory TTL cache for instant revocation and low latency.
3. **Persist auth & integration records via `DocumentStore`**:
   - Better Auth owns `user/{uid}`, `session/{id}`, `account/{id}`, `verification/{id}`, `passkey/{id}`, and `twoFactor/{id}` via `documentStoreAdapter` (`HttpDocumentStore` -> Core `/internal/metadata/*`).
   - Core owns application profiles (`profile/{uid}`: `platformRole`, `grants`, `preferences`, `secondaryEmails`, `orgMembership`).
4. **Preserve `AuthPort` abstraction**:
   - Core and Collab routes depend exclusively on `AuthPort`. `FirebaseAuthAdapter` has been removed; `BetterAuthAdapter` is the sole auth adapter.

## Passkeys (WebAuthn)

Configured via `@better-auth/passkey` in `website/src/lib/auth/server.ts` using helpers in `passkeyConfig.ts`:

- `rpID` / `origin` derived from `BETTER_AUTH_URL` (fallback `NEXT_PUBLIC_APP_URL`), with trailing slashes stripped and origin reduced to scheme+host+port.
- `authenticatorSelection`: `residentKey: "preferred"`, `userVerification: "preferred"`, and **no** `authenticatorAttachment`, so Android Chrome Credential Manager can offer third-party providers (e.g. Bitwarden) as well as platform authenticators.
- Registration/sign-in clients must not pass `authenticatorAttachment: "platform"`.

## Consequences

- Next.js gains `@better-auth` dependencies and route handlers.
- Fastify Core gains `BetterAuthAdapter` implementing `AuthPort`.
- Organization and user integration vaults can safely store refreshable OAuth credentials for MCP and automated sync jobs.
- Local development works with zero reliance on cloud auth endpoints.
