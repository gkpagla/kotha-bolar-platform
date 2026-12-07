-- Repair schema objects referenced by the dashboards and later migrations.
ALTER TABLE public.presence
  ADD COLUMN IF NOT EXISTS is_busy boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.daily_free_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  usage_date date NOT NULL DEFAULT (timezone('Asia/Dhaka', now())::date),
  used_seconds integer NOT NULL DEFAULT 0 CHECK (used_seconds >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, usage_date)
);

ALTER TABLE public.daily_free_usage ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "daily_free_usage_select_own" ON public.daily_free_usage;
CREATE POLICY "daily_free_usage_select_own"
  ON public.daily_free_usage FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

GRANT SELECT ON public.daily_free_usage TO authenticated;

-- The later security_invoker migration expects this view to exist.
CREATE OR REPLACE VIEW public.listener_directory AS
SELECT id, nickname, role, language, avatar_url, is_verified, created_at
FROM public.profiles
WHERE role = 'b';

GRANT SELECT ON public.listener_directory TO authenticated;

ALTER VIEW public.listener_directory SET (security_invoker = true);
