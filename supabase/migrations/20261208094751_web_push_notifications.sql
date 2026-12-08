CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE TABLE support_private.push_subscriptions (
  endpoint text PRIMARY KEY CHECK(length(endpoint) <= 2048),
  user_id uuid NOT NULL,
  session_id uuid NOT NULL,
  p256dh text NOT NULL CHECK(length(p256dh) BETWEEN 80 AND 100),
  auth_secret text NOT NULL CHECK(length(auth_secret) BETWEEN 20 AND 32),
  refreshed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user ON support_private.push_subscriptions(user_id);

CREATE FUNCTION public.save_push_subscription(p_endpoint text,p_p256dh text,p_auth text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); sid uuid:=(auth.jwt()->>'session_id')::uuid;
BEGIN
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=sid AND user_id=actor)
    OR support_private.is_blocked(actor) THEN
    RAISE EXCEPTION 'Session required' USING ERRCODE='42501';
  END IF;
  INSERT INTO support_private.push_subscriptions(endpoint,user_id,session_id,p256dh,auth_secret)
    VALUES (p_endpoint,actor,sid,p_p256dh,p_auth)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=actor,session_id=sid,
      p256dh=EXCLUDED.p256dh,auth_secret=EXCLUDED.auth_secret,refreshed_at=now();
END;
$$;

CREATE FUNCTION support_private.presence_reachable(p_user uuid,p_seen timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(p_seen>now()-interval '75 seconds',false) OR EXISTS (
    SELECT 1 FROM support_private.push_subscriptions s JOIN auth.sessions a
      ON a.id=s.session_id AND a.user_id=s.user_id
    WHERE s.user_id=p_user AND s.refreshed_at>now()-interval '7 days'
      AND (a.not_after IS NULL OR a.not_after>now())
  );
$$;

CREATE FUNCTION public.online_listeners()
RETURNS TABLE(id uuid,nickname text,avatar_url text,is_busy boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p.id,p.nickname,p.avatar_url,s.is_busy
  FROM public.profiles p JOIN public.presence s ON s.user_id=p.id
  WHERE auth.uid() IS NOT NULL AND p.role='b' AND s.is_online
    AND NOT support_private.is_blocked(p.id)
    AND support_private.presence_reachable(p.id,s.last_seen);
$$;

CREATE FUNCTION support_private.notify_push()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target uuid; kind text; webhook text; devices jsonb;
BEGIN
  IF TG_TABLE_NAME='cash_offers' THEN
    target:=NEW.listener_id;
    kind:=NEW.media;
  ELSE
    IF NEW.sender_id IS NOT NULL AND NEW.sender_id=NEW.user_id THEN RETURN NEW; END IF;
    target:=NEW.user_id;
    kind:='chat';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('endpoint',s.endpoint,'keys',
    jsonb_build_object('p256dh',s.p256dh,'auth',s.auth_secret))) INTO devices
    FROM (SELECT p.* FROM support_private.push_subscriptions p
      JOIN auth.sessions a ON a.id=p.session_id AND a.user_id=p.user_id
      WHERE p.user_id=target AND p.refreshed_at>now()-interval '7 days'
        AND (a.not_after IS NULL OR a.not_after>now())
      ORDER BY p.refreshed_at DESC LIMIT 5) s;
  IF devices IS NULL THEN RETURN NEW; END IF;
  SELECT decrypted_secret INTO webhook FROM vault.decrypted_secrets WHERE name='opurnota_push_webhook' LIMIT 1;
  IF webhook IS NULL THEN RETURN NEW; END IF;
  PERFORM net.http_post(url:='https://opurnota-bd.vercel.app/api/push',
    body:=jsonb_build_object('kind',kind,'devices',devices,'tag',
      CASE WHEN kind='chat' THEN 'support-chat' ELSE to_jsonb(NEW)->>'dispatch_id' END),
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||webhook),
    timeout_milliseconds:=5500);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Push dispatch unavailable (%)',SQLSTATE;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cash_offer_push AFTER INSERT ON public.cash_offers
FOR EACH ROW EXECUTE FUNCTION support_private.notify_push();
CREATE TRIGGER support_message_push AFTER INSERT ON public.support_messages
FOR EACH ROW EXECUTE FUNCTION support_private.notify_push();

CREATE TABLE public.listener_work_location (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id),
  latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
  shared_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.listener_work_location ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listener_work_location FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.listener_work_location TO authenticated;
GRANT INSERT(user_id,latitude,longitude,shared_at), UPDATE(latitude,longitude,shared_at), DELETE ON public.listener_work_location TO authenticated;
CREATE POLICY work_location_read ON public.listener_work_location FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY work_location_insert ON public.listener_work_location FOR INSERT TO authenticated
  WITH CHECK(user_id=(SELECT auth.uid()) AND EXISTS(SELECT 1 FROM public.profiles WHERE id=user_id AND role='b'));
CREATE POLICY work_location_update ON public.listener_work_location FOR UPDATE TO authenticated
  USING (user_id=(SELECT auth.uid())) WITH CHECK(user_id=(SELECT auth.uid()));
CREATE POLICY work_location_delete ON public.listener_work_location FOR DELETE TO authenticated
  USING (user_id=(SELECT auth.uid()));

REVOKE ALL ON FUNCTION public.save_push_subscription(text,text,text), public.online_listeners() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(text,text,text), public.online_listeners() TO authenticated;

CREATE OR REPLACE FUNCTION public.cash_start_call(p_media text,p_expected_paisa integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
      AND support_private.presence_reachable(presence.user_id,presence.last_seen) AND NOT support_private.is_blocked(p.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'No listener available'; END IF;
  RETURN d.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.cash_answer_call(p_dispatch uuid,p_accept boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
  UPDATE public.presence SET is_busy=true WHERE user_id=actor AND is_online AND NOT is_busy AND support_private.presence_reachable(actor,last_seen);
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.calls(caller_id,listener_id) VALUES (d.caller_id,actor) RETURNING id INTO accepted_call;
  UPDATE public.cash_dispatches SET state='connected',listener_id=actor,call_id=accepted_call,accepted_at=clock_timestamp() WHERE id=d.id;
  UPDATE public.cash_offers SET state='closed' WHERE dispatch_id=d.id AND state='ringing';
  RETURN accepted_call;
END;
$$;
