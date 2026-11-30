# #29 — Passkeys fail on Android Chrome + Bitwarden

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/29
- **Priority:** P0
- **Status:** Open

## Problem
Passkey registration and sign-in work on desktop browsers but fail on Android Chrome when using Bitwarden as the Credential Manager provider.

## Investigation & Fix
- Inspect `website/src/lib/auth/server.ts` (`passkey({ ... })`) and `website/src/app/(app)/account/security/page.tsx` (`authClient.passkey.addPasskey()`).
- Ensure `authenticatorSelection` uses `residentKey: "preferred"`, `userVerification: "preferred"`, and omits `authenticatorAttachment: "platform"` so Android Credential Manager does not skip third-party providers like Bitwarden.
- Verify `rpID` and `origin` match `BETTER_AUTH_URL` without trailing slashes.

## Acceptance Criteria
- [ ] Passkey registration and sign-in succeed on Android Chrome + Bitwarden.
- [ ] Desktop passkey registration/sign-in continues to work.
- [ ] Add/update test coverage for passkey configuration.
