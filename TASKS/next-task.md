# Next Task

1. (After B2) Wire `useBookingStore` to `loadLiveBookingState()` + `bookingApi` when `resolveDataSource()==='supabase'`; show coin units in live mode.
2. After B2 approval: apply migrations to staging, run RLS smoke tests with real JWTs.
3. After B2: pg_cron schedule for `process_due_bookings()` and `recover_booking_dues()`.
3b. After BOOKING-DECISION-012: adjust the mixed Listener-late + Guest-caused case in `settleBooking` + `_booking_settle` if needed.
3c. SEPARATE TASK/BRANCH (BOOKING-DECISION-011, not this branch): platform-wide coin → taka/paisa (wallet, finish_call, top-up, payouts, balance conversion) after the Admin sets the conversion and instant-call taka rates. Then re-check the `_booking_wallet_*` helpers against the new wallet columns.
4. After owner decision: booking WebRTC path calling `booking_mark_connected` / `booking_end_session`.

5. When an owner answers a BOOKING-DECISION: record exact answer, commit, then implement + test.
