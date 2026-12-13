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
Batch 6 (implement approved decisions 001–008 from commit 2177f45): DONE — ee4c054.
Batch 7 (BOOKING-DECISION-009 from e4cebb2: taka/paisa only, started-minute Guest billing, per-second Listener pay, half-up): DONE in booking scope — see latest commit.
Batch 4 (wire pages/actions to live source): BLOCKED on BOOKING-DECISION-004 (cannot verify without a staging DB with the migrations).

## Completed
- Guest `/home/a/booking`, Listener `/home/b/booking-slots`, Admin `/admin/bookings` (mock store, Bangla, mobile-first).
- Rule engine `lib/booking/rules.ts` + unit tests.
- Additive migrations `20261213120000_add_booking_slots_schema.sql`, `20261213120100_add_booking_slot_functions.sql` (NOT applied anywhere).
- DB tests `supabase/tests/booking/run.sh` (101 rule + 21 concurrency) + preservation snapshot.
- Decision 009: all booking columns `*_paisa`; `billed_minutes` + `paid_seconds`; listener rate numeric(12,2); no default rate (`RATE_NOT_CONFIGURED`); wallet access only via `_booking_wallet_lock/debit/credit`; mappers convert paisa→taka.
- Decisions 001–008 implemented: per-second paisa settlement in mock/rules (005/006), video = audio rate (008), guest no-show refund 0 in rules + DB (003), admin cancel needs review note in mock + DB (001), separate `recover_booking_dues` + `booking_due_recoveries` for instant-call earnings (002), Listener early-end tracking in admin page + report (007).
- Typed RPC client `lib/booking/api.ts`.
- Live mappers `lib/booking/live-mappers.ts`, loader + flag `lib/booking/live-source.ts` (`NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase`, default mock), tests `lib/booking/__tests__/live-mappers.test.ts`.

## Remaining
1. Wire pages + actions to live source (async actions, coin display) — BLOCKED on B2 for verification.
2. Apply migrations to STAGING Supabase — BLOCKED (owner approval + staging project access).
3. Schedule `process_due_bookings()` (pg_cron) — BLOCKED on 2.
4. Booking-specific WebRTC path (call panel) — needs owner decision on reuse of call_signals.
5. Guest-caused unconnected time billing — WAITING on BOOKING-DECISION-010 (interim keeps it billed).
5b. Platform-wide coin removal (wallet, finish_call, top-up, payouts, balance conversion) — WAITING on BOOKING-DECISION-011; outside this branch until answered.
6. Schedule `recover_booking_dues()` alongside `process_due_bookings()` — BLOCKED on 2.

## Blockers
- B1 GitHub push: RESOLVED — branch pushed to origin after the Claude GitHub App was installed.
- B2 Staging Supabase access → BOOKING-DECISION-004.
- B3 Owner decisions 001–009: APPROVED and implemented (009 at e4cebb2). BOOKING-DECISION-010, 011: WAITING_FOR_OWNER.
- B4 Booking migrations depend on the platform wallet being in paisa (BOOKING-DECISION-011) as well as staging (004).

## Changed files (branch vs main)
See `git diff --name-only main...HEAD`.

## Last verified
Typecheck OK · Vitest 55/55 · DB 101/101 rules + 21/21 concurrency · snapshot unchanged · next build OK (pre-existing supabase-js realtime warning only).

## Verify
`npm run typecheck && npm test && npm run test:db && npx next build`

## Next step
Wait for BOOKING-DECISION-010 (Guest-caused time), BOOKING-DECISION-011 (platform coin removal scope) and BOOKING-DECISION-004 (staging). No further independent work in this task.
