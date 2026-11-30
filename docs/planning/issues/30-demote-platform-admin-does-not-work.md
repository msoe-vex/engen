# #30 — Demote platform admin does not work

- **GitHub Issue:** https://github.com/msoe-vex/engen/issues/30
- **Priority:** P0
- **Status:** Open

## Problem
Demoting a `service_admin` to a regular user currently fails.

## Investigation & Fix
- Check the admin user role mutation route in `services/core/src/routes/admin.ts` (and/or `website/src/app/api/admin/users/[uid]/route.ts`).
- Check `website/src/app/(app)/admin/page.tsx` for how the demote action is dispatched and how state updates.

## Acceptance Criteria
- [ ] Platform admin can be demoted to regular user (with guard against demoting the last admin if applicable).
- [ ] UI reflects the updated role without requiring a full-page reload.
- [ ] Add route/unit test coverage.
