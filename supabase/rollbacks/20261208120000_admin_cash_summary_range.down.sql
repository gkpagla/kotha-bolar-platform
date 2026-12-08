-- Manual rollback for 20261208120000_admin_cash_summary_range.sql.
-- Kept outside supabase/migrations so `supabase db push` never runs it.
-- Roll back the app/admin/page.tsx change first (or together); admin_cash_summary() is untouched.
DROP FUNCTION IF EXISTS public.admin_cash_summary_range(date,date);
