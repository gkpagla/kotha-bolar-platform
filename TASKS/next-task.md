# Next Task

1. Live data adapter: `NEXT_PUBLIC_BOOKING_DATA_SOURCE=supabase` switches pages to `lib/booking/api.ts`; unset/`mock` keeps mock store. No .env edits (document the variable only).
2. After B2 approval: apply migrations to staging, run RLS smoke tests with real JWTs.
3. After B2: pg_cron schedule for `process_due_bookings()`.
4. After owner decision: booking WebRTC path calling `booking_mark_connected` / `booking_end_session`.
