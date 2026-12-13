# Booking Slots v1 — Owner Decisions

Rule: unclear business / financial / refund / penalty / pricing / permission / access items are recorded here as WAITING_FOR_OWNER. No code is changed for them until the owner answers and the answer is committed here first.

Note: items 005–008 describe behaviour already present in the branch (commit 6df5563) as a provisional default. It stays as-is until the owner answers; it is not deployed and the migrations are not applied anywhere.

---

## BOOKING-DECISION-001 — Guest cancels a confirmed booking
- Question: Can a Guest cancel their own confirmed (fee-reserved) booking before start? If yes, what refund (full / partial / none) and up to how long before start?
- Claude recommendation: Allow until 60 minutes before start with full refund; no Guest cancellation inside 60 minutes.
- Owner answer: Guest cannot cancel a confirmed booking. Admin may cancel after verified review with full Guest refund.
- Status: APPROVED
- Commit SHA: pending

## BOOKING-DECISION-002 — Due recovery from instant-call earnings
- Question: Should a Listener's unpaid no-show penalty (due) also be recovered from regular instant-call earnings? (Requires changing `finish_call`; currently only booking earnings recover dues.)
- Claude recommendation: No for v1 — keep instant-call settlement unchanged; recover only from booking earnings.
- Owner answer: Recover unpaid no-show penalties from all future Listener earnings, including regular instant-call earnings. Do not change `finish_call`; use separate due recovery.
- Status: APPROVED
- Commit SHA: pending

## BOOKING-DECISION-003 — Guest no-show refund
- Question: If the Guest never joins but the Listener is ready, does the Guest get any refund, and is the Listener paid anything?
- Claude recommendation: No Guest refund; Listener paid 0 (rule 7: only connected time) — or owner may choose a waiting fee for the Listener.
- Owner answer: If Guest never joins, Guest gets no refund and Listener gets no payment because connected time is zero.
- Status: APPROVED
- Commit SHA: pending

## BOOKING-DECISION-004 — Staging Supabase access
- Question: Provide the staging Supabase project ref and approve applying the two booking migrations there (never production).
- Claude recommendation: Use a separate staging project or a Supabase branch of production.
- Owner answer: Listener is paid for actual connected seconds using integer paisa settlement.
- Status: APPROVED
- Commit SHA: pending

## BOOKING-DECISION-005 — Rounding of paid connected time
- Question: Listener earning is currently paid per whole connected minute (partial minute dropped). Instant calls bill Guests per started minute. Which rounding for bookings: floor, ceil, or per-second?
- Claude recommendation: Per whole connected minute (floor) for Listener payout; Guest fee is fixed by the booking anyway.
- Owner answer: Refund the Guest proportionally for actual unused time. Do not round the refund up to whole minutes.
- Status: APPROVED
- Commit SHA: pending

## BOOKING-DECISION-006 — Late-join refund rounding
- Question: Listener late join is currently rounded UP to whole minutes for the Guest refund (30 s late = 1 minute refunded). Keep?
- Claude recommendation: Keep rounding up (favours the Guest).
- Owner answer: No automatic penalty for Listener ending early. Pay actual connected time and track repeated cases for Admin review.
- Status: APPROVED
- Commit SHA: pending

## BOOKING-DECISION-007 — Listener ends the session early
- Question: Not covered by the locked rules. Currently the Guest gets the unused time refunded and the Listener is paid only connected time. Is any penalty applied to the Listener?
- Claude recommendation: Refund unused time, no penalty in v1; track count for admin review.
- Owner answer: Audio and video use the current Admin-configured regular rates. If both currently share one rate, use that. A later Admin video rate may differ. Round the 10% penalty half-up.
- Status: APPROVED
- Commit SHA: pending

## BOOKING-DECISION-008 — Video rate and penalty rounding
- Question: (a) The instant-call system has one rate (10 coins/min) for audio and video; booking settings default video = audio = 10. Confirm, or set a separate video rate? (b) The 10% penalty is rounded half-up to whole coins. Confirm?
- Claude recommendation: (a) Keep video = audio = 10 until the admin sets a video rate. (b) Round half-up.
- Owner answer: —
- Status: WAITING_FOR_OWNER
- Commit SHA: —
