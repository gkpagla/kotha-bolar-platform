/*
# New-user trigger: auto-create profile, wallet, presence

1. Plain-English summary
   When a user signs up through Supabase Auth, this trigger runs automatically
   and creates their profile, wallet (0 coins) and presence (offline) rows. It
   reads the phone, role and nickname from the user's metadata that the app
   sets during registration.

2. Functions
   - `public.is_admin()` — SECURITY DEFINER helper returning true if the caller's
     profile has role 'admin'. Used by future admin policies.
   - `public.handle_new_user()` — SECURITY DEFINER trigger on `auth.users`
     AFTER INSERT. Reads `raw_user_meta_data` keys `phone`, `role`, `nickname`
     and inserts into `profiles`, `wallets`, `presence`.

3. Security
   - Both functions are SECURITY DEFINER (they must write during signup, when no
     RLS identity exists yet) with a pinned search_path.
   - EXECUTE on both is revoked from PUBLIC/anon and granted to authenticated
     plus the postgres role used by Supabase's auth trigger machinery
     (supabase_auth_admin runs trigger functions internally; triggers execute
     with the table owner regardless of EXECUTE, the grant covers is_admin RPC).

4. Important notes
   - The signup client MUST pass phone/role/nickname in options.data so this
     trigger can read them. Missing nickname falls back to 'User'.
*/

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin');
$$;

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
  IF new_role NOT IN ('a', 'b', 'admin') THEN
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

REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon;