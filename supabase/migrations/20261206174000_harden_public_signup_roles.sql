/*
# Security migration: prevent public signup role escalation

Public signup metadata may choose only Group A ('a') or Group B ('b').
The 'admin' role is intentionally excluded from this trigger and must be
assigned only by a trusted administrative process.

This migration updates the existing new-user trigger without changing or
upgrading any existing profiles. Existing admin accounts are preserved.
*/

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_role text;
  new_phone text;
  new_nickname text;
BEGIN
  new_role := COALESCE(NULLIF(lower(TRIM(new.raw_user_meta_data->>'role')), ''), 'a');

  -- Public signup may never create an admin profile. Existing admin profiles
  -- are not touched by this trigger or migration.
  IF new_role NOT IN ('a', 'b') THEN
    new_role := 'a';
  END IF;

  new_phone := COALESCE(NULLIF(TRIM(new.raw_user_meta_data->>'phone'), ''), split_part(new.email, '@', 1));
  new_nickname := COALESCE(NULLIF(TRIM(new.raw_user_meta_data->>'nickname'), ''), 'ইউজার');

  INSERT INTO public.profiles (id, nickname, phone, role)
  VALUES (new.id, new_nickname, new_phone, new_role)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.wallets (user_id, balance, total_earned, total_spent)
  VALUES (new.id, 0, 0, 0)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.presence (user_id, is_online, last_seen)
  VALUES (new.id, false, now())
  ON CONFLICT (user_id) DO NOTHING;

  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon;
