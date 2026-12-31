# #104 — Show backup job progress and standardize rate-limit notices

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/104
- **Priority:** P3
- **Status:** Open

## Details

Backup export/import can run as a worker job, but the website only shows a success toast after the job finishes. Users need a pending notification while the job is running.

Rate-limit errors already include `retryAfterSec`, but the website copy is inconsistent and some screens still look for the old "too many requests" text. Every rate-limited notice should use the same message and say when to try again.

## Acceptance criteria

- Worker backup export shows `Preparing notebook backup…` until the ZIP download starts, then the existing success toast.
- Worker backup import shows `Importing notebook backup…` until the job finishes, then the existing success toast.
- Failed or timed-out backup jobs dismiss the pending toast and show the error.
- Core 429 responses become `Rate limit reached. Try again in <wait>.` when `retryAfterSec` or `Retry-After` is present, otherwise `Rate limit reached. Try again later.`
- Email verification resend still starts its cooldown from a 429, including the rewritten message.
