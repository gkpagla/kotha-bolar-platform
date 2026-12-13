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
Batch 4 (wire pages/actions to live source): BLOCKED on BOOKING-DECISION-004 (cannot verify without a staging DB with the migrations).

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
5. Policy decisions — see TASKS/booking-slots-v1-decisions.md (WAITING_FOR_OWNER).

## Blockers
- B1 GitHub push: RESOLVED — branch pushed to origin after the Claude GitHub App was installed.
- B2 Staging Supabase access → BOOKING-DECISION-004.
- B3 Owner decisions → BOOKING-DECISION-001, 002, 003, 005, 006, 007, 008 (all WAITING_FOR_OWNER).

## Changed files (branch vs main)
See `git diff --name-only main...HEAD`.

## Last verified
Typecheck OK · Vitest 50/50 · DB 80/80 rules + 17/17 concurrency · next build OK (pre-existing supabase-js realtime warning only).

## Verify
`npm run typecheck && npm test && npm run test:db && npx next build`

## Next step
Wait for B2 (staging Supabase ref + approval) and B3 (owner decisions); no further independent work in this task.
