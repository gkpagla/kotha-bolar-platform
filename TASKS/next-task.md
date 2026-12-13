# Next Task

1. (After B2) Wire `useBookingStore` to `loadLiveBookingState()` + `bookingApi` when `resolveDataSource()==='supabase'`; show coin units in live mode.
2. After B2 approval: apply migrations to staging, run RLS smoke tests with real JWTs.
3. After B2: pg_cron schedule for `process_due_bookings()` and `recover_booking_dues()`.
3b. After BOOKING-DECISION-010: adjust Guest-caused billing in `settleBooking` + `_booking_settle` if the owner chooses connected-only billing.
3c. After BOOKING-DECISION-011: platform wallet/call/top-up taka migration (separate task if so decided); then re-check `_booking_wallet_*` helpers against the new wallet columns.
4. After owner decision: booking WebRTC path calling `booking_mark_connected` / `booking_end_session`.

5. When an owner answers a BOOKING-DECISION: record exact answer, commit, then implement + test.
