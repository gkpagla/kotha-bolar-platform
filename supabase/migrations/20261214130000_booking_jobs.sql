CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule('booking-settlement-v1','* * * * *','SELECT public.process_due_bookings(200);');
SELECT cron.schedule('booking-recovery-v1','* * * * *','SELECT public.recover_booking_dues(500);');
