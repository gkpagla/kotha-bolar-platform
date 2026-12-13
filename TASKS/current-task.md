# Current Task — Booking Slots v1

## New session: read first
1. TASKS/current-task.md  2. TASKS/booking-slots-v1-decisions.md  3. AI-Handoff-Checkpoint.md  4. `git log -1`
Continue from the last recorded status. Never redo completed batches. Never guess owner decisions.

- Repo: gkpagla/kotha-bolar-platform (only). Do NOT use opurnota-native-ecosystem.
- Branch: `feature/booking-slots-v1` (base: main @ fb50c50). Never merge to main, never deploy.
- Spec: `docs/BOOKING-SLOTS-V1.md`

## Status
Batch 1 (UI + rules + migrations + tests): DONE — commit 6df5563.
Batch 2 (task system): DONE — see latest commit.
Batch 3 (live-data mappers + loader, flag default = mock): DONE — see latest commit.
Batch 5 (owner decision system): DONE — see latest commit.
Batch 6 (implement approved decisions 001–008 from commit 2177f45): DONE — see latest commit.
Batch 4 (wire pages/actions to live source): BLOCKED on BOOKING-DECISION-004 (cannot verify without a staging DB with the migrations).

## Completed
- Guest `/home/a/booking`, Listener `/home/b/booking-slots`, Admin `/admin/bookings` (mock store, Bangla, mobile-first).
- Rule engine `lib/booking/rules.ts` + unit tests.
- Additive migrations `20261213120000_add_booking_slots_schema.sql`, `20261213120100_add_booking_slot_functions.sql` (NOT applied anywhere).
- DB tests `supabase/tests/booking/run.sh` (97 rule + 21 concurrency) + preservation snapshot.
- Decisions 001–008 implemented: per-second paisa settlement in mock/rules (005/006), video = audio rate (008), guest no-show refund 0 in rules + DB (003), admin cancel needs review note in mock + DB (001), separate `recover_booking_dues` + `booking_due_recoveries` for instant-call earnings (002), Listener early-end tracking in admin page + report (007).
- Typed RPC client `lib/booking/api.ts`.
- Live mappers `lib/booking/live-mappers.ts`, loader + flag `lib/booking/live-source.ts` (`NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase`, default mock), tests `lib/booking/__tests__/live-mappers.test.ts`.

## Remaining
1. Wire pages + actions to live source (async actions, coin display) — BLOCKED on B2 for verification.
2. Apply migrations to STAGING Supabase — BLOCKED (owner approval + staging project access).
3. Schedule `process_due_bookings()` (pg_cron) — BLOCKED on 2.
4. Booking-specific WebRTC path (call panel) — needs owner decision on reuse of call_signals.
5. DB per-second settlement (005/006 in SQL) — WAITING on BOOKING-DECISION-009.
6. Schedule `recover_booking_dues()` alongside `process_due_bookings()` — BLOCKED on 2.

## Blockers
- B1 GitHub push: RESOLVED — branch pushed to origin after the Claude GitHub App was installed.
- B2 Staging Supabase access → BOOKING-DECISION-004.
- B3 Owner decisions 001–008: APPROVED (2177f45) and implemented. BOOKING-DECISION-009: WAITING_FOR_OWNER.

## Changed files (branch vs main)
See `git diff --name-only main...HEAD`.

## Last verified
Typecheck OK · Vitest 54/54 · DB 97/97 rules + 21/21 concurrency · snapshot unchanged · next build OK (pre-existing supabase-js realtime warning only).

## Verify
`npm run typecheck && npm test && npm run test:db && npx next build`

## Next step
Wait for BOOKING-DECISION-009 (then convert `_booking_settle` to per-second) and BOOKING-DECISION-004 (staging). No further independent work in this task.
