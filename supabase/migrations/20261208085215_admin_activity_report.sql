-- Rollback: DROP FUNCTION public.admin_activity_report();
CREATE FUNCTION public.admin_activity_report()
RETURNS TABLE(event text, target text, actor uuid, occurred_at timestamptz, amount_paisa bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT activity.event, activity.target, activity.actor, activity.occurred_at, activity.amount_paisa
    FROM (
      SELECT CASE WHEN a.blocked THEN 'block' ELSE 'unblock' END AS event,
        a.user_id::text AS target, a.actor_id AS actor, a.created_at AS occurred_at, NULL::bigint AS amount_paisa
      FROM support_private.account_action_log a
      UNION ALL
      SELECT 'rate', r.media, r.actor, r.created_at, r.new_paisa::bigint
      FROM support_private.cash_rate_history r
      UNION ALL
      SELECT c.kind || '_' || c.status, c.user_id::text, c.reviewed_by, c.reviewed_at, c.paisa
      FROM public.cash_requests c WHERE c.reviewed_by IS NOT NULL AND c.reviewed_at IS NOT NULL
    ) activity
    ORDER BY activity.occurred_at DESC, activity.event, activity.target
    LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_activity_report() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activity_report() TO authenticated;
