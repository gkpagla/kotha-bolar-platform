ALTER TABLE public.presence
  ADD COLUMN accepts_audio boolean NOT NULL DEFAULT true,
  ADD COLUMN accepts_video boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.cash_start_call(p_media text, p_expected_paisa integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid:=auth.uid();
  d public.cash_dispatches%ROWTYPE;
  rate public.cash_rates%ROWTYPE;
  free_left int;
  balance bigint;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='a') OR support_private.is_blocked(actor) THEN
    RAISE EXCEPTION 'Caller access required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO STRICT rate FROM public.cash_rates WHERE media=p_media;
  IF p_expected_paisa IS DISTINCT FROM rate.customer_paisa THEN RAISE EXCEPTION 'Call rate changed'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,1));
  PERFORM support_private.cash_reap(actor);
  SELECT * INTO d FROM public.cash_dispatches WHERE caller_id=actor AND state IN ('ringing','connected') FOR UPDATE;
  IF FOUND THEN
    IF (d.state='ringing' AND d.expires_at<=clock_timestamp()) OR (d.state='connected' AND
      coalesce(d.stop_at,d.accepted_at+interval '45 seconds')<=clock_timestamp()) THEN
      PERFORM support_private.cash_close(d.id,clock_timestamp());
    ELSE RAISE EXCEPTION 'A call is already active'; END IF;
  END IF;
  SELECT greatest(0,60-used_seconds) INTO free_left FROM public.daily_free_usage
    WHERE user_id=actor AND usage_date=(now() AT TIME ZONE 'Asia/Dhaka')::date;
  SELECT balance_paisa INTO balance FROM public.cash_wallets WHERE user_id=actor;
  IF coalesce(free_left,60)=0 AND coalesce(balance,0)<rate.customer_paisa THEN RAISE EXCEPTION 'Insufficient cash balance'; END IF;
  INSERT INTO public.cash_dispatches(caller_id,media,customer_paisa,listener_paisa)
    VALUES(actor,p_media,rate.customer_paisa,rate.listener_paisa) RETURNING * INTO d;
  INSERT INTO public.cash_offers(dispatch_id,listener_id,caller_id,media,expires_at)
    SELECT d.id,p.id,actor,p_media,d.expires_at FROM public.presence presence
      JOIN public.profiles p ON p.id=presence.user_id
    WHERE p.role='b' AND presence.is_online AND NOT presence.is_busy
      AND (CASE p_media WHEN 'audio' THEN presence.accepts_audio WHEN 'video' THEN presence.accepts_video ELSE false END) AND NOT EXISTS (SELECT 1 FROM support_private.call_answer_reservations r WHERE r.listener_id=p.id AND r.hold_until>clock_timestamp())
      AND support_private.presence_reachable(presence.user_id,presence.last_seen) AND NOT support_private.is_blocked(p.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'No listener available'; END IF;
  RETURN d.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cash_answer_call(p_dispatch uuid, p_accept boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid:=auth.uid(); d public.cash_dispatches%ROWTYPE; accepted_call uuid;
BEGIN
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='b') THEN
    RAISE EXCEPTION 'Listener access required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO d FROM public.cash_dispatches WHERE id=p_dispatch FOR UPDATE;
  IF NOT FOUND OR d.state<>'ringing' OR d.expires_at<=clock_timestamp() THEN RETURN NULL; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.cash_offers WHERE dispatch_id=d.id AND listener_id=actor AND state='ringing') THEN RETURN NULL; END IF;
  IF p_accept IS DISTINCT FROM true THEN
    UPDATE public.cash_offers SET state='closed' WHERE dispatch_id=d.id AND listener_id=actor;
    IF NOT EXISTS(SELECT 1 FROM public.cash_offers WHERE dispatch_id=d.id AND state='ringing') THEN
      PERFORM support_private.cash_close(d.id,clock_timestamp());
    END IF;
    RETURN NULL;
  END IF;
  IF support_private.is_blocked(actor) OR support_private.is_blocked(d.caller_id) THEN RETURN NULL; END IF;
  UPDATE public.presence SET is_busy=true WHERE user_id=actor AND is_online AND NOT is_busy AND (CASE d.media WHEN 'audio' THEN accepts_audio WHEN 'video' THEN accepts_video ELSE false END) AND NOT EXISTS (SELECT 1 FROM support_private.call_answer_reservations r WHERE r.listener_id=actor AND r.hold_until>clock_timestamp() AND r.dispatch_id<>d.id) AND support_private.presence_reachable(actor,last_seen);
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.calls(caller_id,listener_id) VALUES (d.caller_id,actor) RETURNING id INTO accepted_call;
  UPDATE public.cash_dispatches SET state='connected',listener_id=actor,call_id=accepted_call,accepted_at=clock_timestamp() WHERE id=d.id;
  UPDATE public.cash_offers SET state='closed' WHERE dispatch_id=d.id AND state='ringing';
  RETURN accepted_call;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cash_reserve_call_answer(p_dispatch uuid, p_token uuid, p_release boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  d public.cash_dispatches%rowtype;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.cash_offers where dispatch_id = p_dispatch and listener_id = actor) then return 'unavailable'; end if;
  select * into d from public.cash_dispatches where id = p_dispatch for update;
  if p_release then
    delete from support_private.call_answer_reservations where dispatch_id = p_dispatch and listener_id = actor and token = p_token;
    return 'released';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 2));
  if EXISTS (SELECT 1 FROM support_private.call_answer_reservations r WHERE r.listener_id=actor AND r.hold_until>clock_timestamp() AND r.dispatch_id<>p_dispatch) then return 'held'; end if;
  if d.listener_id is distinct from actor and d.state = 'connected' then return 'taken'; end if;
  if d.state is distinct from 'ringing' or d.expires_at <= clock_timestamp()
    or support_private.is_blocked(actor) or support_private.is_blocked(d.caller_id)
    or not exists (select 1 from public.cash_offers where dispatch_id = p_dispatch and listener_id = actor and state = 'ringing')
    or not exists (select 1 from public.presence where user_id = actor and is_online and not is_busy and (CASE d.media WHEN 'audio' THEN accepts_audio WHEN 'video' THEN accepts_video ELSE false END) and support_private.presence_reachable(actor,last_seen))
  then return 'unavailable'; end if;

  insert into support_private.call_answer_reservations as r (dispatch_id,listener_id,token,hold_until)
    values (d.id, actor, p_token, least(d.expires_at, clock_timestamp() + interval '12 seconds'))
    on conflict (dispatch_id) do update set listener_id = excluded.listener_id, token = excluded.token, hold_until = excluded.hold_until
    where r.hold_until <= clock_timestamp();
  if found then return 'reserved'; end if;
  return 'held';
end;
$function$;

CREATE OR REPLACE FUNCTION public.cash_incoming()
 RETURNS SETOF cash_offers
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid:=auth.uid();
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='b') THEN RETURN; END IF;
  PERFORM support_private.cash_reap(actor);
  RETURN QUERY SELECT o.* FROM public.cash_offers o JOIN public.presence s ON s.user_id=o.listener_id
    WHERE o.listener_id=actor AND o.state='ringing' AND s.is_online AND NOT s.is_busy
    AND (CASE o.media WHEN 'audio' THEN s.accepts_audio WHEN 'video' THEN s.accepts_video ELSE false END)
    AND expires_at>clock_timestamp() ORDER BY expires_at,dispatch_id LIMIT 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.online_listeners_by_media()
 RETURNS TABLE(id uuid, nickname text, avatar_url text, is_busy boolean, accepts_audio boolean, accepts_video boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT p.id,p.nickname,p.avatar_url,(s.is_busy OR EXISTS (SELECT 1 FROM support_private.call_answer_reservations r WHERE r.listener_id=p.id AND r.hold_until>clock_timestamp())),s.accepts_audio,s.accepts_video
  FROM public.profiles p JOIN public.presence s ON s.user_id=p.id
  WHERE auth.uid() IS NOT NULL AND p.role='b' AND s.is_online AND (s.accepts_audio OR s.accepts_video)
    AND NOT support_private.is_blocked(p.id)
    AND support_private.presence_reachable(p.id,s.last_seen);
$function$;

REVOKE ALL ON FUNCTION public.online_listeners_by_media() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.online_listeners_by_media() TO authenticated;
