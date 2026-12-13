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

## BOOKING-DECISION-009 — Taka-based per-second settlement
- Question: How should Guest minute charging and Listener per-second payment work?
- Owner answer: Coin system is removed from the entire platform, not only booking. All wallet, booking, billing, payout and report calculations use taka/paisa only. Guest billing uses started-minute ceiling: ceil(actual connected seconds / 60) × Admin Guest minute rate. Listener payment uses actual connected seconds: Admin Listener minute rate × connected seconds / 60. Waiting time, buffer, late unused time and disconnected time are not paid. Final fractional paisa rounds half-up. BOOKING-DECISION-004 remains pending only for staging database access/migration approval; it is unrelated to the coin decision.
- Status: APPROVED
- Commit SHA: e4cebb2 (approval; first version 56649dc)

## BOOKING-DECISION-010 — Guest-caused unconnected time under started-minute billing
- Question: Decision 009 bills the Guest ceil(actual connected seconds / 60) × Guest minute rate. Locked rules 8–9 say a Guest who leaves early gets no refund (10-minute booking, Guest leaves at 4 → Listener paid 4 minutes, rest to platform), and decision 003 says a Guest no-show gets no refund. A Guest who joins late also shortens connected time. When the unconnected time is caused by the Guest (Guest no-show, Guest joins late, Guest leaves early), does the Guest pay the full booked time (rules 8–9 / decision 003), or only the started minutes of connected time (decision 009)?
- Claude recommendation: Guest pays the full booked time when the Guest caused the unconnected time (keeps rules 8–9 and decision 003). Decision 009 started-minute billing applies when the Listener, the system or a verified technical failure caused it (Listener late, Listener ended early, technical failure, connection setup/disconnects).
- Owner answer: Guest late join, no-show or early leave হলে full booked fee charge হবে; refund হবে না. Listener/system/verified technical problem হলে actual connected time অনুযায়ী charge/refund হবে.
- Status: APPROVED — IMPLEMENTED (rules, mock, DB, tests)
- Commit SHA: 49ce525 (approval)

## BOOKING-DECISION-011 — Scope of platform-wide coin removal
- Question: Decision 009 removes coins from the entire platform (wallet, billing, payout, reports). That needs changes to existing objects this booking task was told not to change: wallets.balance and transactions.amount (integer coins), coin_packages, the top-up flow, finish_call (10 coins/min, 50% share, 60 free seconds/day), payouts and admin screens, plus converting every existing user's coin balance. (a) Should this be done in this booking branch or as a separate approved task/branch? (b) What is the conversion rate from existing coins to taka for current balances, earnings and pending payouts (coin packages have different taka-per-coin prices)? (c) What are the regular instant-call rates in taka/paisa that replace 10 coins/min?
- Claude recommendation: (a) Separate task and branch, because it rewrites existing wallet/call functions and touches live balances. (b) and (c) Owner to set explicitly; no default assumed. Booking migrations are applied only after that conversion.
- Owner answer: Coin removal পুরো platform-এর জন্য আলাদা task/branch হবে. এই booking branch-এ existing wallet, finish_call, top-up বা balances change করা যাবে না. Existing coin-to-taka conversion rate এবং regular instant-call taka rate পরে Admin নির্ধারণ করবে. Rate না দেওয়া পর্যন্ত migration/production apply pending থাকবে.
- Status: APPROVED_FOR_SEPARATE_TASK
- Commit SHA: 49ce525 (approval)
- Interim: Booking schema, functions, mock and tests may use integer paisa; existing wallet, call and top-up objects remain unchanged in this branch.

## BOOKING-DECISION-012 — Listener late and Guest-caused loss in the same booking
- Question: Decision 010 charges the full booked fee when the Guest joins late or leaves early. If the Listener was ALSO late in the same booking (example: Listener checks in 2 minutes late, then the Guest leaves early at minute 5), should the Guest still pay the full booked fee, or get the Listener's 2 late minutes refunded and pay the rest in full?
- Claude recommendation: Refund the Listener's late minutes (the Listener caused them); charge the rest of the booking in full (the Guest caused that loss).
- Owner answer: If the Listener is late, refund the Listener-caused late minutes. If the Guest then leaves early, the remaining Guest-caused unused time is not refunded and remains charged; a Guest no-show remains no refund under decision 003.
- Status: APPROVED — IMPLEMENTED (matches the interim already in rules, mock and DB; DB test 5c4 added)
- Commit SHA: 0c6da26 (approval)
