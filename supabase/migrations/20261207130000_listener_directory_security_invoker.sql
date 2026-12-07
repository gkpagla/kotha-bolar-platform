-- Make the public listener directory obey the querying user's grants and RLS.
-- This prevents the view owner from bypassing the phone-column restrictions.
ALTER VIEW public.listener_directory SET (security_invoker = true);
