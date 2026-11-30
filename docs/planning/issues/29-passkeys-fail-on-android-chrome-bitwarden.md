# #29 — Passkeys fail on Android Chrome + Bitwarden

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/29
- **Status:** Open

## Details
Passkey registration/sign-in fails on Android Chrome + Bitwarden. Check `authenticatorSelection` (`residentKey: preferred`, `userVerification: preferred`, omit `authenticatorAttachment: platform`), verify `rpID`/`origin`, and add test coverage.
