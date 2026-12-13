# Current Task — Booking Slots v1

- Repo: gkpagla/kotha-bolar-platform (only). Do NOT use opurnota-native-ecosystem.
- Branch: `feature/booking-slots-v1` (base: main @ fb50c50). Never merge to main, never deploy.
- Spec: `docs/BOOKING-SLOTS-V1.md`

## Status
Batch 1 (UI + rules + migrations + tests): DONE — commit 6df5563.
Batch 2 (task system): DONE — see latest commit.
Batch 3 (live-data mappers + loader, flag default = mock): DONE — see latest commit.
Batch 4 (wire pages/actions to live source): BLOCKED on B2 (cannot verify without a staging DB with the migrations).

## Completed
- Guest `/home/a/booking`, Listener `/home/b/booking-slots`, Admin `/admin/bookings` (mock store, Bangla, mobile-first).
- Rule engine `lib/booking/rules.ts` + unit tests.
- Additive migrations `20261213120000_add_booking_slots_schema.sql`, `20261213120100_add_booking_slot_functions.sql` (NOT applied anywhere).
- DB tests `supabase/tests/booking/run.sh` (80 rule + 17 concurrency) + preservation snapshot.
- Typed RPC client `lib/booking/api.ts`.
- Live mappers `lib/booking/live-mappers.ts`, loader + flag `lib/booking/live-source.ts` (`NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase`, default mock), tests `lib/booking/__tests__/live-mappers.test.ts`.

## Remaining
1. Wire pages + actions to live source (async actions, coin display) — BLOCKED on B2 for verification.
2. Apply migrations to STAGING Supabase — BLOCKED (owner approval + staging project access).
3. Schedule `process_due_bookings()` (pg_cron) — BLOCKED on 2.
4. Booking-specific WebRTC path (call panel) — needs owner decision on reuse of call_signals.
5. Policy decisions — BLOCKED (owner): confirmed-booking cancel by Guest; due recovery from instant-call earnings; guest no-show refund.

## Blockers
- B1 GitHub push: 403 "Claude doesn't have GitHub access to gkpagla/kotha-bolar-platform". Fix: reconnect https://claude.ai/connect-github and install the Claude GitHub App on the repo. Commits are kept locally until then. Re-checked after user reconnected: git push still 403 at the git proxy, although `gh api` shows push permission; the Claude GitHub App likely still needs installing on the repo/org (https://github.com/apps/claude/installations/select_target), possibly followed by a new session.
- B2 Staging Supabase project ref + approval to apply migrations there (never production).
- B3 Owner decisions listed in Remaining #5.

## Changed files (branch vs main)
See `git diff --name-only main...HEAD`.

## Last verified
Typecheck OK · Vitest 50/50 · DB 80/80 rules + 17/17 concurrency · next build OK (pre-existing supabase-js realtime warning only).

## Verify
`npm run typecheck && npm test && npm run test:db && npx next build`

## Next step
Push branch once B1 is fixed. Then wait for B2/B3; no further independent work in this task.
