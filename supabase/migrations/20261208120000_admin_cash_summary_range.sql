-- Read-only, admin-only cash summary for an inclusive Asia/Dhaka date range.
-- Same definitions as admin_cash_summary(): ledger sums per kind (platform, charge,
-- earning, ...) by created_at, plus paid requests by reviewed_at. The monthly
-- function stays unchanged. Keep the bounds in sync with app/admin/page.tsx.
CREATE FUNCTION public.admin_cash_summary_range(p_from date,p_to date)
RETURNS TABLE(kind text,paisa bigint) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from < DATE '2020-01-01' OR p_to > v_today
    OR p_from > p_to OR p_to - p_from + 1 > 366 THEN
    RAISE EXCEPTION 'Invalid date range' USING ERRCODE='22023';
  END IF;
  v_start := p_from::timestamp AT TIME ZONE 'Asia/Dhaka';
  v_end := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Dhaka';
  RETURN QUERY SELECT l.kind,sum(l.paisa)::bigint FROM public.cash_ledger l
    WHERE l.created_at>=v_start AND l.created_at<v_end GROUP BY l.kind
    UNION ALL SELECT 'paid',coalesce(sum(r.paisa),0)::bigint FROM public.cash_requests r
      WHERE r.status='paid' AND r.reviewed_at>=v_start AND r.reviewed_at<v_end;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_cash_summary_range(date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_cash_summary_range(date,date) TO authenticated;
