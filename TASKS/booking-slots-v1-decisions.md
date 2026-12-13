# Booking Slots v1 — Owner Decisions

Rule: unclear business, financial, refund, penalty, pricing, permission and access items are recorded here. No code is changed for pending items.

## BOOKING-DECISION-001 — Guest cancels a confirmed booking
- Question: Can a Guest cancel their own confirmed fee-reserved booking before start?
- Claude recommendation: Allow until 60 minutes before start with full refund.
- Owner answer: Guest cannot cancel a confirmed booking. Admin may cancel after verified review with full Guest refund.
- Status: APPROVED
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-002 — Due recovery from instant-call earnings
- Question: Should an unpaid Listener no-show penalty be recovered from regular instant-call earnings?
- Claude recommendation: Recover only from booking earnings.
- Owner answer: Recover unpaid no-show penalties from all future Listener earnings, including regular instant-call earnings. Do not change finish_call. Use separate due recovery.
- Status: APPROVED
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-003 — Guest no-show refund
- Question: If Guest never joins but Listener is ready, does Guest get a refund and does Listener get paid?
- Claude recommendation: No Guest refund and zero Listener payment.
- Owner answer: Guest gets no refund. Listener gets no payment because connected time is zero.
- Status: APPROVED
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-004 — Staging Supabase access
- Question: Provide staging Supabase project ref and approve applying booking migrations there.
- Claude recommendation: Use a separate staging project.
- Owner answer: Staging access is not provided yet. Do not apply migrations to production. Continue UI, typed loaders, migration preparation, RLS preparation, mock/local tests, typecheck and build work. Keep database application pending.
- Status: APPROVED_FOR_NON_DB_WORK
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-005 — Rounding of paid connected time
- Question: How should Listener payment round partial connected time?
- Claude recommendation: Whole connected minute floor.
- Owner answer: Listener is paid for actual connected seconds using integer paisa settlement.
- Status: APPROVED
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-006 — Late-join refund rounding
- Question: How should Guest refund be calculated when Listener joins late?
- Claude recommendation: Round late join up to whole minutes.
- Owner answer: Refund Guest proportionally for actual unused time. Do not round the refund up to whole minutes.
- Status: APPROVED
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-007 — Listener ends the session early
- Question: Is there a penalty when Listener ends early?
- Claude recommendation: Refund unused time and no automatic penalty.
- Owner answer: No automatic penalty. Pay Listener for actual connected time and track repeated cases for Admin review.
- Status: APPROVED
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-008 — Video rate and penalty rounding
- Question: Should Video use the same rate as Audio, and how should the 10% penalty round?
- Claude recommendation: Use current configured rates and round half-up.
- Owner answer: Audio and Video use the current Admin-configured regular rates. If both currently share one rate, use that. A later Admin Video rate may differ. Round the 10% penalty half-up.
- Status: APPROVED
- Commit SHA: 2177f45 (approval)

## BOOKING-DECISION-009 — Coin units for per-second settlement
- Question: Decisions 005/006 require per-second settlement in integer paisa. The live wallet stores whole coins (integer), and coin packages have different taka-per-coin prices, so a booking cannot be converted to paisa exactly. (a) In the database, should booking money be tracked in a smaller unit (for example 1/100 coin) with the wallet credited/debited in whole coins, and if so how is the leftover fraction handled (Guest, Listener or platform)? (b) For sub-paisa remainders in per-second maths: round refund half-up, round Listener earning down, platform keeps the remainder — confirm?
- Claude recommendation: (a) Track booking amounts in 1/100 coin; credit the Listener floor(whole coins), refund the Guest round-half-up(whole coins), platform keeps the remainder so totals always balance. (b) Yes as written.
- Owner answer: —
- Status: WAITING_FOR_OWNER
- Commit SHA: —
- Interim: mock UI (taka/paisa) implements 005/006 per-second with half-up refund and floored earning; database settlement keeps whole-minute logic until this is answered.
