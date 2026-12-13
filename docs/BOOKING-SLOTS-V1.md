# Booking Slots v1 — আগাম সেশন বুকিং

Branch: `feature/booking-slots-v1`. Not merged, not deployed, and **no production database changes**.

## 1. What is included

| Layer | Files | Status |
|---|---|---|
| Bangla mobile-first UI (Guest, Listener, Admin) | `app/home/a/booking`, `app/home/b/booking-slots`, `app/admin/bookings`, `components/booking/booking-ui.tsx` | Runs on the **mock store** |
| Pure rule engine | `lib/booking/rules.ts`, `lib/booking/types.ts`, `lib/booking/format.ts` | Unit-tested |
| Mock data and store | `lib/booking/mock-data.ts`, `lib/booking/mock-store.ts` (browser `localStorage` only) | Not connected to the wallet |
| Supabase schema, RLS and atomic functions | `supabase/migrations/20261213120000_add_booking_slots_schema.sql`, `supabase/migrations/20261213120100_add_booking_slot_functions.sql` | **Not applied** to any project |
| Typed RPC client | `lib/booking/api.ts` | Ready, not wired into the UI yet |
| Tests | `lib/booking/__tests__/*`, `supabase/tests/booking/*` | Unit, database and concurrency tests |

Existing features are untouched. The only edits to existing files are an additive entry card on `/home/a` and `/home/b` and an icon button on `/admin`.

## 2. UI routes

| Route | Page | Who |
|---|---|---|
| `/home/a/booking` | আগাম সেশন বুকিং | Guest (Group A) |
| `/home/b/booking-slots` | আমার বুকিং স্লট | Listener (Group B) |
| `/admin/bookings` | বুকিং ম্যানেজমেন্ট | Admin (uses the existing `is_admin` RPC) |

**Local preview:** run `npm run dev`, then open a route with `?preview=1`, for example `http://localhost:3000/home/a/booking?preview=1`. The `?preview=1` flag skips login **only in development builds**. Production builds always require auth. All three pages share one mock dataset in the browser. Reset it with the ↺ button on the Admin page.

### Guest page
- Listener list with profile photo (initial fallback), name, hobby and verification status.
- Audio-only or Audio + Video availability.
- Available date, start and end windows.
- Session-mode choice and a duration selector (10-minute steps, minimum 10).
- Start-time chips that already respect the 1-minute gap.
- Fee preview at the current regular rate, then a confirmation modal that requires accepting the rules.
- Upcoming list with:
  - live countdown, fixed start and end times, and the locked rate
  - waiting-room state
  - running progress
  - extension button, or an ending warning if the next slot is booked
- History with refund and connected minutes, plus the refund and no-show rules card.

### Listener page
- Summary tiles: total free time, upcoming bookings, expected income and outstanding due.
- Live session card, and an automatic next-booking waiting screen with check-in (it opens after the 1-minute gap, or 5 minutes before start).
- Slot creation:
  - calendar with days that have slots highlighted
  - start and end time inputs
  - Audio only or Audio + Video
  - several draft slots saved together
- Per-slot edit dialog and an enable/disable switch.
- Booking cards showing guest name, mode, duration, expected or actual income, check-in status and no-show status or risk.
- Penalty and due summary.

### Admin page
- Booking feature ON/OFF (mock), and a mock rate editor that shows confirmed rates stay locked.
- Report tiles: guest fee, listener earning, refund, platform revenue, penalty and current due.
- All bookings, with these filters:
  - guest, listener and audio/video
  - status chips for all 8 states with counts
- Each booking shows actual connection, guest fee, listener earning, refund, penalty and due, plus an expandable **audit history** timeline.
- All slots, with a listener filter and an enable/disable switch.

Every page has loading (skeleton), empty, error (with retry) and feature-off states. Buttons have Bangla `aria-label`s and pressed/expanded states.

## 3. Booking states

| State | Bangla | Meaning |
|---|---|---|
| `pending` | অপেক্ষমাণ | Created, payment not yet held (mock only; the DB confirms immediately) |
| `confirmed` | নিশ্চিত | Full fee reserved, rate locked |
| `waiting` | ওয়েটিং রুম | Within 5 min of start, or a participant checked in or joined |
| `running` | চলমান | Session connected inside the fixed window |
| `completed` | সম্পন্ন | Settled normally (including guest early exit and late join) |
| `cancelled` | বাতিল | Cancelled before start (Guest: pending only; Admin: full refund) |
| `refunded` | রিফান্ড | Verified technical failure: unused time refunded |
| `no_show` | নো-শো | `no_show_party` = `listener` (full refund + penalty) or `guest` (no penalty) |

## 4. Locked business rules → where enforced

| # | Rule | Client (`rules.ts`) | Database |
|---|---|---|---|
| 1 | Minimum 10 minutes | `isValidDuration`, `validateBookingRequest` | `CHECK duration_minutes >= 10`, `BOOKING_TOO_SHORT` |
| 2 | 1-minute gap | `violatesBookingGap`, `findAvailableStarts` | Exclusion constraint `bookings_listener_gap` on `[starts_at, ends_at + 1 min)` |
| 3–5 | Fixed start/end; setup time inside the window; end never moves | `settleBooking` caps connected time | `_booking_settle` uses only `starts_at`/`ends_at` |
| 6 | Late Listener → unused time refunded (decisions 006 + 009: Guest billed ceil(connected seconds / 60) minutes, refund never rounded up) | `settleBooking` | `_booking_settle` (`billed_minutes`, `refunded_minutes`) |
| 7 | Listener paid only for connected time (decisions 005 + 009: Listener rate × connected seconds / 60, final paisa half-up) | `settleBooking` | `_booking_settle` (`paid_seconds`, `listener_rate_paisa` numeric) |
| 8–9 | Guest early exit → no refund (10 min, exits at 4 → Listener paid 4, rest platform) | `settleBooking` | `booking_end_session` → `guest_left_early` |
| 10 | Extension only if the next 10 minutes are free | `getExtensionState` | `booking_extend` (availability check + exclusion constraint) |
| 11 | Guest cannot touch another Guest's booking | `canGuestModifyBooking` | RLS + participant checks in every function |
| 12 | Next-booking waiting screen after the gap | `nextWaitingScreenAt` | — (UI) |
| 13 | Listener no-show at +5 min: full refund, 10% penalty (half-up, decision 008), deduct available balance, rest becomes due, recovered from ALL future earnings (decision 002) | `settleBooking`, `recoverDueFromEarning` | `_booking_settle`, `booking_dues`, `process_due_bookings`, `recover_booking_dues` (instant-call earnings, `booking_due_recoveries`; `finish_call` unchanged) |
| 14 | Guest absent, Listener ready → no penalty, no Guest refund, no Listener pay (decision 003) | `settleBooking` | `no_show_party = 'guest'`, refund 0 even if the Listener was late |
| 15 | Verified technical failure → refund unused time only | `settleBooking` | `admin_apply_booking_technical_refund` (once) |
| 16 | Regular Admin audio/video rate in paisa (decisions 008, 009) | `lockRate` | `booking_settings.audio_rate_paisa` / `video_rate_paisa`: no default (decision 011 interim); enabling without rates raises `RATE_NOT_CONFIGURED` |
| 17 | Confirmed rate stays locked | `lockRate` stored on the booking | `guest_rate_paisa` / `listener_rate_paisa` on the row |
| 18 | Instant calls unchanged | — | No existing function or table altered (verified by test) |
| D-001 | Guest cannot cancel a confirmed booking; Admin cancels only after verified review, full refund | `canGuestCancelBooking`, mock `adminCancelBooking` (note required) | `admin_cancel_booking` raises `REVIEW_NOTE_REQUIRED` without a note |
| D-007 | Listener ends early: no automatic penalty, paid for connected time, unused time refunded, repeated cases tracked | `settleBooking`, Admin report card | `admin_booking_report.listener_early_end` (count + `repeated`) |

Extra protections in the database:
- **Duplicate booking:** `UNIQUE (guest_id, client_request_id)` makes a retry return the same booking. A Guest also cannot hold two overlapping bookings (`bookings_guest_no_overlap`).
- **Concurrency:** booking takes a `FOR UPDATE` lock on the slot. The exclusion constraints are the final guard. Wallet debits use `balance >= fee` inside the same transaction.
- **Refund protection:** `CHECK refund + listener_earning <= reserved`. Settlement is idempotent (`settled_at`), and unique ledger rows allow one refund and one earning per booking.
- **Overlapping slots:** exclusion constraint `booking_slots_no_overlap`.

## 5. Mock calculation (UI only)

The mock rate card uses ৳5/min for audio and video (decision 008), with a 50% Listener share. All money is taka/paisa — there are no coins (decision 009). The Guest is billed ceil(connected seconds / 60) minutes and the rest of the reserve is refunded. The Listener is paid rate × connected seconds / 60, with the final paisa rounded half-up. Decision 010: if the Guest joins late, never joins or leaves early, the full booked fee is charged with no refund. If the Listener, the system or a verified technical failure caused the lost time, the Guest pays only for connected time. Decision 012: when the Listener was also late, the Listener's late minutes are refunded and the Guest-caused rest is charged.

| Scenario | Guest pays | Refund | Listener | Platform |
|---|---|---|---|---|
| 10 min, full | ৳50 | ৳0 | ৳25 | ৳25 |
| Listener 2 min late | ৳50 | ৳10 | ৳20 (8 min) | ৳20 |
| Guest exits after 4 min | ৳50 | ৳0 | ৳10 (4 min) | ৳40 |
| Listener no-show, balance ৳3 | ৳50 | ৳50 | ৳0, penalty ৳5 (৳3 deducted, ৳2 due) | ৳5 penalty |
| Listener 90 s late (9 started minutes billed) | ৳50 | ৳5 | ৳21.25 (8 min 30 s) | ৳23.75 |
| Connection setup 60 s (540 s connected) | ৳50 | ৳5 | ৳22.50 | ৳22.50 |
| Listener ends early after 5 min 30 s (6 billed) | ৳50 | ৳20 | ৳13.75 | ৳16.25 |
| Guest no-show (Listener ready) | ৳50 | ৳0 | ৳0 | ৳50 |
| Technical failure, 20 min, 12 connected | ৳100 | ৳40 | ৳30 | ৳30 |

The mock is **not** connected to the live wallet. The database stores every amount as integer paisa (`*_paisa` columns). Every wallet movement goes through `_booking_wallet_lock`, `_booking_wallet_debit` and `_booking_wallet_credit`, which treat the wallet amount as paisa. Converting the platform wallet itself from coins is BOOKING-DECISION-011.

## 6. Database functions (in the new migrations)

- **Listener:** `create_booking_slot`, `update_booking_slot`, `set_booking_slot_enabled`, `booking_listener_check_in`.
- **Guest:** `create_booking` (full fee reservation), `booking_guest_join`, `booking_extend`.
- **Both participants:** `booking_mark_connected`, `booking_end_session`, `settle_booking`, `get_listener_booked_ranges` (no guest identity).
- **Admin / system:** `process_due_bookings`, `recover_booking_dues`, `admin_update_booking_settings`, `admin_cancel_booking`, `admin_apply_booking_technical_refund`, `admin_booking_report`.
- **Internal, not executable by clients:** `_booking_settle`, `_booking_audit`, `_booking_participant_role`, `_booking_is_system`.

All writes go through these functions. Clients only have `SELECT` under RLS. The feature is **OFF by default** (`booking_settings.feature_enabled = false`).

## 7. Tests

```bash
npm run typecheck   # TypeScript
npm test            # Vitest: rules, fee preview, settlement, RPC contract
npm run test:db     # Local Postgres: migrations + rule tests + concurrency tests
```

`npm run test:db` builds a throwaway local database (`opurnota_booking_test`) on a minimal Supabase stub. It applies **all** migrations and proves that every pre-existing function, column, policy, constraint and trigger is byte-for-byte unchanged. It also re-applies the booking migrations to check idempotency, then runs 102 rule assertions and 21 concurrency checks (including parallel due recovery). The concurrency checks run 20 parallel guests on one slot, duplicate submits, overspend races and parallel settlement. Never point it at a real project.

## 8. Backend work still pending

1. Apply the two migrations to a **staging** Supabase project, then review RLS with real JWTs.
2. Schedule `process_due_bookings()` every minute (pg_cron or an Edge Function with the service role).
3. Wire the pages to `lib/booking/api.ts` and Supabase realtime instead of the mock store. Add a role check on each page.
4. Connect booked sessions to the WebRTC call panel through a booking-specific path. Call `booking_mark_connected` and `booking_end_session` from it. `request_call` / `finish_call` must **not** be reused, so instant-call billing and free minutes stay unchanged.
5. Owner decisions 001–008 are approved and implemented (see `TASKS/booking-slots-v1-decisions.md`).
   BOOKING-DECISION-009 (taka/paisa, started-minute Guest billing, per-second Listener pay) is APPROVED and implemented in rules, mock and database.
   BOOKING-DECISION-010 is APPROVED and implemented. BOOKING-DECISION-011: platform-wide coin removal is a separate task/branch; this branch never changes the existing wallet, finish_call, top-up or balances. BOOKING-DECISION-012 is APPROVED and implemented.
   The booking migrations must not be applied before the platform wallet is in paisa (011) and staging is approved (004).
   Schedule `recover_booking_dues()` together with `process_due_bookings()`.
6. Platform revenue has no wallet. It is recorded in `booking_ledger` rows with `user_id = NULL`.
7. Push notifications for booking reminders and check-in.

## 9. No production data changes

- No migration was applied to any Supabase project. `.env`, secrets and service keys were not touched.
- No existing RPC, table, policy or trigger is modified. This is verified by `supabase/tests/booking/run.sh` and `lib/booking/__tests__/api-contract.test.ts`.
- The UI uses mock data in the browser's `localStorage` only.

## 10. Live data source (prepared, off by default)

- `NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase` selects the live loader (`lib/booking/live-source.ts`); anything else uses the mock store. Not set in any `.env` by this branch.
- Row → UI mapping is in `lib/booking/live-mappers.ts` (paisa → taka), unit-tested against the migration's column list.
- Wiring the pages' actions to `bookingApi` waits for the migrations on a staging project.
