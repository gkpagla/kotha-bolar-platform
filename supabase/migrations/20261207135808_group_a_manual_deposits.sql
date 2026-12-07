CREATE OR REPLACE FUNCTION public.admin_adjust_cash(
  p_id uuid, p_user uuid, p_paisa bigint, p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  note text := coalesce(nullif(btrim(p_reason), ''), 'অ্যাডমিনের সরাসরি জমা');
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND role = 'a') THEN
    RAISE EXCEPTION 'Direct deposits are only available for Group A';
  END IF;
  IF p_id IS NULL OR p_paisa IS NULL OR p_paisa NOT BETWEEN 1 AND 100000000 OR char_length(note) > 200 THEN
    RAISE EXCEPTION 'Invalid direct deposit';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.cash_ledger
    WHERE source = p_id AND kind = 'adjustment' AND user_id = p_user AND paisa = p_paisa
  ) THEN
    RETURN;
  END IF;

  PERFORM support_private.cash_post(
    p_user, 'adjustment', p_paisa, p_id, note || ' · ' || auth.uid()::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_adjust_cash(uuid, uuid, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_adjust_cash(uuid, uuid, bigint, text) TO authenticated;
