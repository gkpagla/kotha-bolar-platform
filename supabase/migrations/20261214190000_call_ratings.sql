/*
# Call ratings

After a connected call ends, the guest (role 'a') can give the listener
1-5 stars and an optional short comment, once per call, within 7 days.
Guests see each listener's average rating in the listener list.

- public.call_ratings: one row per call (keyed by cash_dispatches.id).
  Not readable directly by clients; comments are only for admins.
- public.rate_call(p_dispatch, p_stars, p_comment): caller-checked insert.
- public.listener_rating_summary(p_ids): average and count per listener.
*/

CREATE TABLE public.call_ratings (
  dispatch_id uuid PRIMARY KEY REFERENCES public.cash_dispatches(id) ON DELETE CASCADE,
  caller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  listener_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR length(comment) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX call_ratings_listener ON public.call_ratings (listener_id);
ALTER TABLE public.call_ratings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_ratings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.call_ratings TO authenticated;
CREATE POLICY call_ratings_admin_read ON public.call_ratings FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

CREATE FUNCTION public.rate_call(p_dispatch uuid, p_stars integer, p_comment text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  d public.cash_dispatches%ROWTYPE;
  note text := nullif(btrim(coalesce(p_comment, '')), '');
BEGIN
  IF actor IS NULL OR support_private.is_blocked(actor) THEN
    RAISE EXCEPTION 'Caller access required' USING ERRCODE = '42501';
  END IF;
  IF p_stars IS NULL OR p_stars NOT BETWEEN 1 AND 5 OR length(note) > 300 THEN
    RAISE EXCEPTION 'Invalid rating' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.cash_dispatches WHERE id = p_dispatch;
  IF NOT FOUND OR d.caller_id <> actor OR d.listener_id IS NULL OR d.media_at IS NULL
     OR d.state <> 'closed' OR d.closed_at < now() - interval '7 days' THEN
    RAISE EXCEPTION 'Call not found' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.call_ratings (dispatch_id, caller_id, listener_id, stars, comment)
    VALUES (d.id, actor, d.listener_id, p_stars, note);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Already rated' USING ERRCODE = '23505';
END;
$$;

CREATE FUNCTION public.listener_rating_summary(p_ids uuid[])
RETURNS TABLE (listener_id uuid, average numeric, total integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.listener_id, round(avg(r.stars), 1), count(*)::integer
  FROM public.call_ratings r
  WHERE auth.uid() IS NOT NULL AND r.listener_id = ANY (p_ids[1:200])
  GROUP BY r.listener_id;
$$;

REVOKE ALL ON FUNCTION public.rate_call(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rate_call(uuid, integer, text) TO authenticated;
REVOKE ALL ON FUNCTION public.listener_rating_summary(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listener_rating_summary(uuid[]) TO authenticated;
