CREATE TABLE support_private.closed_accounts (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id),
  previous_ban timestamptz,
  closure_ban timestamptz NOT NULL
);

CREATE OR REPLACE FUNCTION support_private.is_blocked(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.support_threads WHERE user_id = p_user_id AND blocked)
      OR EXISTS (SELECT 1 FROM support_private.closed_accounts WHERE user_id = p_user_id);
$$;

CREATE FUNCTION public.admin_account_closed(p_user uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  RETURN EXISTS (SELECT 1 FROM support_private.closed_accounts WHERE user_id = p_user);
END;
$$;

CREATE FUNCTION public.admin_set_account_closed(p_user uuid, p_closed boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old_ban timestamptz; closure_until timestamptz;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_closed IS NULL THEN RAISE EXCEPTION 'Account status required'; END IF;
  PERFORM 1 FROM public.profiles WHERE id = p_user AND role IN ('a', 'b') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF p_closed THEN
    SELECT banned_until INTO STRICT old_ban FROM auth.users WHERE id = p_user FOR UPDATE;
    closure_until := GREATEST(now() + interval '100 years', old_ban);
    INSERT INTO support_private.closed_accounts(user_id, previous_ban, closure_ban)
      VALUES (p_user, old_ban, closure_until) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN; END IF;
    UPDATE auth.users SET banned_until = closure_until WHERE id = p_user;
    DELETE FROM auth.sessions WHERE user_id = p_user;
    UPDATE public.presence SET is_online = false WHERE user_id = p_user;
  ELSE
    DELETE FROM support_private.closed_accounts WHERE user_id = p_user
      RETURNING previous_ban, closure_ban INTO old_ban, closure_until;
    IF NOT FOUND THEN RETURN; END IF;
    UPDATE auth.users SET banned_until = old_ban WHERE id = p_user AND banned_until = closure_until;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_account_closed(uuid), public.admin_set_account_closed(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_account_closed(uuid), public.admin_set_account_closed(uuid, boolean) TO authenticated;
