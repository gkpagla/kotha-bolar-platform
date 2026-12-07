CREATE TABLE public.admin_verification_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL,
  user_id uuid NOT NULL,
  was_verified boolean NOT NULL,
  is_verified boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_verification_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_verification_log FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_list_users(p_search text DEFAULT '', p_group text DEFAULT '', p_offset integer DEFAULT 0)
RETURNS TABLE (
  id uuid, nickname text, role text, is_verified boolean, created_at timestamptz,
  balance integer, total_earned integer, total_spent integer, matching_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  search_term text := lower(left(btrim(coalesce(p_search, '')), 100));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    SELECT p.id, p.nickname, p.role, p.is_verified, p.created_at,
           w.balance, w.total_earned, w.total_spent, count(*) OVER ()
    FROM public.profiles p
    LEFT JOIN public.wallets w ON w.user_id = p.id
    WHERE (coalesce(p_group, '') = '' OR p.role = p_group)
      AND (search_term = '' OR strpos(lower(p.nickname), search_term) > 0 OR strpos(p.id::text, search_term) > 0)
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 25 OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$$;

CREATE FUNCTION public.admin_user_activity(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'transactions', coalesce((
      SELECT jsonb_agg(to_jsonb(tx) ORDER BY tx.created_at DESC, tx.id DESC) FROM (
        SELECT t.id, t.type, t.amount, t.created_at
        FROM public.transactions t WHERE t.user_id = p_user_id
        ORDER BY t.created_at DESC, t.id DESC LIMIT 10
      ) tx
    ), '[]'::jsonb),
    'calls', coalesce((
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.started_at DESC, c.id DESC) FROM (
        SELECT s.id, s.started_at, s.ended_at, s.duration_minutes, s.caller_id = p_user_id AS outgoing
        FROM public.calls s WHERE s.caller_id = p_user_id OR s.listener_id = p_user_id
        ORDER BY s.started_at DESC, s.id DESC LIMIT 10
      ) c
    ), '[]'::jsonb)
  );
END;
$$;

CREATE FUNCTION public.admin_set_user_verified(p_user_id uuid, p_verified boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  previous boolean;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_verified IS NULL THEN RAISE EXCEPTION 'Verification status is required'; END IF;
  SELECT p.is_verified INTO STRICT previous FROM public.profiles p
    WHERE p.id = p_user_id AND p.role IN ('a', 'b') FOR UPDATE;
  IF previous = p_verified THEN RETURN; END IF;
  UPDATE public.profiles SET is_verified = p_verified WHERE id = p_user_id;
  INSERT INTO public.admin_verification_log(actor_id, user_id, was_verified, is_verified)
    VALUES (auth.uid(), p_user_id, previous, p_verified);
END;
$$;

CREATE POLICY admin_read_reports ON public.reports
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

CREATE POLICY admin_read_payout_requests ON public.payout_requests
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

REVOKE ALL ON FUNCTION public.admin_list_users(text, text, integer),
  public.admin_user_activity(uuid), public.admin_set_user_verified(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, integer),
  public.admin_user_activity(uuid), public.admin_set_user_verified(uuid, boolean) TO authenticated;
