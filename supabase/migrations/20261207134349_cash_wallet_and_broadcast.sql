-- The BDT ledger is separate until a legacy conversion rate is approved.
CREATE TABLE public.cash_wallets (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id),
  balance_paisa bigint NOT NULL DEFAULT 0 CHECK (balance_paisa >= 0)
);
CREATE TABLE public.cash_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id),
  kind text NOT NULL CHECK (kind IN ('deposit','charge','earning','platform','adjustment','withdrawal','refund','bonus')),
  paisa bigint NOT NULL CHECK (paisa <> 0),
  source uuid NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind,source)
);
CREATE INDEX cash_ledger_user ON public.cash_ledger(user_id,id DESC);
CREATE TABLE public.cash_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  kind text NOT NULL CHECK (kind IN ('deposit','withdrawal')),
  paisa bigint NOT NULL CHECK (paisa BETWEEN 1 AND 100000000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','paid','rejected')),
  method text CHECK (method IN ('bkash','nagad','rocket')),
  account text,
  ref text,
  due_on date,
  reviewed_by uuid REFERENCES public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind,method,ref)
);
CREATE INDEX cash_requests_user ON public.cash_requests(user_id,created_at DESC);
CREATE TABLE public.cash_rates (
  media text PRIMARY KEY CHECK (media IN ('audio','video')),
  customer_paisa integer NOT NULL CHECK (customer_paisa BETWEEN 1 AND 100000000),
  listener_paisa integer NOT NULL CHECK (listener_paisa > 0 AND listener_paisa <= customer_paisa)
);
INSERT INTO public.cash_rates VALUES ('audio',500,250),('video',1000,500);
CREATE TABLE support_private.cash_rate_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  media text NOT NULL, old_paisa integer NOT NULL, new_paisa integer NOT NULL,
  actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.cash_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cash_wallets,public.cash_ledger,public.cash_requests,public.cash_rates FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.cash_wallets,public.cash_ledger,public.cash_rates TO authenticated;
GRANT SELECT (id,user_id,kind,paisa,status,method,ref,due_on,created_at) ON public.cash_requests TO authenticated;
CREATE POLICY cash_wallets_read ON public.cash_wallets FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY cash_ledger_read ON public.cash_ledger FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY cash_requests_read ON public.cash_requests FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY cash_rates_read ON public.cash_rates FOR SELECT TO authenticated USING (true);

CREATE FUNCTION support_private.cash_post(p_user uuid,p_kind text,p_paisa bigint,p_source uuid,p_note text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF p_paisa=0 THEN RETURN; END IF;
  IF p_user IS NOT NULL THEN
    INSERT INTO public.cash_wallets(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
    UPDATE public.cash_wallets SET balance_paisa=balance_paisa+p_paisa
      WHERE user_id=p_user AND balance_paisa+p_paisa>=0;
    IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient cash balance'; END IF;
  END IF;
  INSERT INTO public.cash_ledger(user_id,kind,paisa,source,note)
    VALUES(p_user,p_kind,p_paisa,p_source,p_note);
END;
$$;

CREATE FUNCTION public.cash_request(p_id uuid,p_kind text,p_paisa bigint,p_method text DEFAULT NULL,p_account text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid();
  member_role text;
  created uuid;
  account_number text:=btrim(p_account);
BEGIN
  SELECT role INTO member_role FROM public.profiles WHERE id=actor;
  IF member_role IS NULL OR support_private.is_blocked(actor) OR
     NOT coalesce((p_kind='deposit' AND member_role='a') OR (p_kind='withdrawal' AND member_role='b'),false) THEN
    RAISE EXCEPTION 'Cash request not available' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR p_paisa IS NULL OR p_paisa NOT BETWEEN 1 AND 100000000 THEN
    RAISE EXCEPTION 'Invalid cash amount';
  END IF;
  IF p_kind='withdrawal' AND (p_paisa<10000 OR p_method IS NULL OR
      p_method NOT IN ('bkash','nagad','rocket') OR account_number IS NULL OR account_number !~ '^[0-9]{6,20}$') THEN
    RAISE EXCEPTION 'Invalid withdrawal details';
  END IF;
  INSERT INTO public.cash_requests(id,user_id,kind,paisa,method,account,due_on)
    VALUES(p_id,actor,p_kind,p_paisa,
      CASE WHEN p_kind='withdrawal' THEN p_method END,
      CASE WHEN p_kind='withdrawal' THEN account_number END,
      CASE WHEN p_kind='withdrawal' THEN support_private.next_payout_day((now() AT TIME ZONE 'Asia/Dhaka')::date) END)
    ON CONFLICT(id) DO NOTHING RETURNING id INTO created;
  IF NOT FOUND THEN
    IF EXISTS(SELECT 1 FROM public.cash_requests r WHERE r.id=p_id AND r.user_id=actor
      AND r.kind=p_kind AND r.paisa=p_paisa AND (p_kind='deposit' OR (r.method=p_method AND r.account=account_number))) THEN RETURN p_id; END IF;
    RAISE EXCEPTION 'Request reference already used';
  END IF;
  IF p_kind='withdrawal' THEN
    PERFORM support_private.cash_post(actor,'withdrawal',-p_paisa,p_id,'উত্তোলনের জন্য সংরক্ষিত');
  END IF;
  PERFORM support_private.post(actor,NULL,CASE WHEN p_kind='deposit' THEN 'payment' ELSE 'withdrawal' END,
    format('টাকার রিকোয়েস্ট: ৳%s',round(p_paisa::numeric/100,2)),'cash_request:'||p_id::text);
  RETURN created;
END;
$$;

CREATE FUNCTION public.admin_cash_requests(p_kind text,p_offset int DEFAULT 0)
RETURNS TABLE(id uuid,user_id uuid,nickname text,paisa bigint,status text,method text,account text,ref text,due_on date,created_at timestamptz,total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT r.id,r.user_id,p.nickname,r.paisa,r.status,r.method,r.account,r.ref,r.due_on,r.created_at,count(*) OVER()
    FROM public.cash_requests r JOIN public.profiles p ON p.id=r.user_id
    WHERE r.kind=p_kind ORDER BY (r.status='pending') DESC,r.created_at DESC,r.id
    LIMIT 25 OFFSET greatest(coalesce(p_offset,0),0);
END;
$$;

CREATE FUNCTION public.admin_review_cash(p_id uuid,p_action text,p_method text DEFAULT NULL,p_ref text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  r public.cash_requests%ROWTYPE;
  reference text:=upper(btrim(p_ref));
  method_name text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT r FROM public.cash_requests WHERE id=p_id FOR UPDATE;
  IF r.status <> 'pending' THEN RETURN; END IF;
  IF p_action='rejected' THEN
    UPDATE public.cash_requests SET status='rejected',reviewed_by=auth.uid(),reviewed_at=now() WHERE id=p_id;
    IF r.kind='withdrawal' THEN PERFORM support_private.cash_post(r.user_id,'refund',r.paisa,r.id,'বাতিল উত্তোলনের টাকা ফেরত'); END IF;
  ELSE
    method_name:=CASE WHEN r.kind='deposit' THEN p_method ELSE r.method END;
    IF method_name IS NULL OR method_name NOT IN ('bkash','nagad','rocket') OR
       reference IS NULL OR reference !~ '^[A-Z0-9]{4,40}$' THEN RAISE EXCEPTION 'Invalid payment reference'; END IF;
    IF r.kind='deposit' AND p_action='approved' THEN
      UPDATE public.cash_requests SET status=p_action,ref=reference,method=method_name,reviewed_by=auth.uid(),reviewed_at=now() WHERE id=p_id;
      PERFORM support_private.cash_post(r.user_id,'deposit',r.paisa,r.id,'যাচাইকৃত টাকা জমা');
    ELSIF r.kind='withdrawal' AND p_action='paid' AND r.due_on <= (now() AT TIME ZONE 'Asia/Dhaka')::date THEN
      UPDATE public.cash_requests SET status=p_action,ref=reference,reviewed_by=auth.uid(),reviewed_at=now() WHERE id=p_id;
    ELSE RAISE EXCEPTION 'Invalid status or payment not due';
    END IF;
  END IF;
  PERFORM support_private.post(r.user_id,NULL,CASE WHEN r.kind='deposit' THEN 'payment' ELSE 'withdrawal' END,
    CASE p_action WHEN 'approved' THEN 'ওয়ালেটে টাকা যোগ হয়েছে।' WHEN 'paid' THEN 'উত্তোলনের টাকা পাঠানো হয়েছে।'
      ELSE 'টাকার রিকোয়েস্ট বাতিল হয়েছে।' END,'cash_review:'||p_id::text);
END;
$$;

CREATE FUNCTION public.admin_set_cash_rate(p_media text,p_paisa int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_rate public.cash_rates%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT old_rate FROM public.cash_rates WHERE media=p_media FOR UPDATE;
  IF p_paisa IS NULL OR p_paisa<old_rate.listener_paisa OR p_paisa>100000000 THEN
    RAISE EXCEPTION 'Rate must cover listener payment';
  END IF;
  IF old_rate.customer_paisa=p_paisa THEN RETURN; END IF;
  UPDATE public.cash_rates SET customer_paisa=p_paisa WHERE media=p_media;
  INSERT INTO support_private.cash_rate_history(media,old_paisa,new_paisa,actor) VALUES(p_media,old_rate.customer_paisa,p_paisa,auth.uid());
END;
$$;

CREATE FUNCTION public.admin_adjust_cash(p_id uuid,p_user uuid,p_paisa bigint,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE reason text:=btrim(p_reason);
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  IF p_id IS NULL OR p_paisa IS NULL OR p_paisa=0 OR p_paisa NOT BETWEEN -100000000 AND 100000000 OR
     reason IS NULL OR char_length(reason) NOT BETWEEN 1 AND 200 OR
     NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_user AND role='a') THEN RAISE EXCEPTION 'Invalid adjustment'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  IF EXISTS(SELECT 1 FROM public.cash_ledger WHERE source=p_id AND kind='adjustment' AND user_id=p_user AND paisa=p_paisa) THEN RETURN; END IF;
  PERFORM support_private.cash_post(p_user,'adjustment',p_paisa,p_id,reason||' · '||auth.uid()::text);
END;
$$;

CREATE TABLE public.cash_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id uuid NOT NULL REFERENCES public.profiles(id),
  media text NOT NULL REFERENCES public.cash_rates(media),
  customer_paisa int NOT NULL,
  listener_paisa int NOT NULL,
  listener_id uuid REFERENCES public.profiles(id),
  call_id uuid UNIQUE REFERENCES public.calls(id),
  state text NOT NULL DEFAULT 'ringing' CHECK (state IN ('ringing','connected','closed')),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '30 seconds'),
  accepted_at timestamptz,
  caller_ready boolean NOT NULL DEFAULT false,
  listener_ready boolean NOT NULL DEFAULT false,
  caller_seen_at timestamptz,
  listener_seen_at timestamptz,
  media_at timestamptz,
  free_seconds int,
  stop_at timestamptz,
  paid_seconds int,
  closed_at timestamptz
);
CREATE UNIQUE INDEX cash_dispatch_open_caller ON public.cash_dispatches(caller_id) WHERE state IN ('ringing','connected');
CREATE INDEX cash_dispatch_activity ON public.cash_dispatches(state,expires_at);
CREATE TABLE public.cash_offers (
  dispatch_id uuid NOT NULL REFERENCES public.cash_dispatches(id),
  listener_id uuid NOT NULL REFERENCES public.profiles(id),
  caller_id uuid NOT NULL REFERENCES public.profiles(id),
  media text NOT NULL,
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'ringing' CHECK(state IN ('ringing','closed')),
  PRIMARY KEY(dispatch_id,listener_id)
);
CREATE INDEX cash_offers_listener ON public.cash_offers(listener_id,state,expires_at);
ALTER TABLE public.cash_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cash_dispatches,public.cash_offers FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.cash_dispatches,public.cash_offers TO authenticated;
CREATE POLICY cash_dispatch_parties ON public.cash_dispatches FOR SELECT TO authenticated
  USING (caller_id=(SELECT auth.uid()) OR listener_id=(SELECT auth.uid()));
CREATE POLICY cash_offer_recipient ON public.cash_offers FOR SELECT TO authenticated
  USING (listener_id=(SELECT auth.uid()));

CREATE FUNCTION support_private.cash_close(p_id uuid,p_when timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  d public.cash_dispatches%ROWTYPE;
  elapsed int:=0;
  paid int:=0;
  free_used int:=0;
  charge bigint:=0;
  earning bigint:=0;
  available bigint;
BEGIN
  SELECT * INTO STRICT d FROM public.cash_dispatches WHERE id=p_id FOR UPDATE;
  IF d.state='closed' THEN RETURN; END IF;
  IF d.media_at IS NOT NULL THEN
    elapsed:=greatest(0,floor(extract(epoch FROM least(p_when,d.stop_at)-d.media_at))::int);
    free_used:=least(elapsed,d.free_seconds);
    paid:=elapsed-free_used;
    UPDATE public.daily_free_usage SET used_seconds=least(60,used_seconds+free_used),updated_at=p_when
      WHERE user_id=d.caller_id AND usage_date=(d.media_at AT TIME ZONE 'Asia/Dhaka')::date;
    SELECT balance_paisa INTO available FROM public.cash_wallets WHERE user_id=d.caller_id FOR UPDATE;
    paid:=least(paid::bigint,(coalesce(available,0)/d.customer_paisa)*60)::int;
    charge:=((paid+59)/60)::bigint*d.customer_paisa;
    earning:=(paid::bigint*d.listener_paisa+30)/60;
    PERFORM support_private.cash_post(d.caller_id,'charge',-charge,d.id,'কল চার্জ');
    PERFORM support_private.cash_post(d.listener_id,'earning',earning,d.id,'কল থেকে আয়');
    PERFORM support_private.cash_post(NULL,'platform',charge-earning,d.id,'প্ল্যাটফর্মের অংশ');
  END IF;
  IF d.call_id IS NOT NULL THEN
    UPDATE public.calls SET ended_at=least(p_when,coalesce(d.stop_at,p_when)),duration_minutes=(elapsed+59)/60
      WHERE id=d.call_id AND ended_at IS NULL;
    UPDATE public.presence SET is_busy=false WHERE user_id=d.listener_id;
  END IF;
  UPDATE public.cash_offers SET state='closed' WHERE dispatch_id=p_id AND state='ringing';
  UPDATE public.cash_dispatches SET state='closed',paid_seconds=paid,closed_at=p_when WHERE id=p_id;
END;
$$;

CREATE FUNCTION support_private.cash_reap(p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d public.cash_dispatches%ROWTYPE;
BEGIN
  FOR d IN SELECT * FROM public.cash_dispatches
    WHERE state <> 'closed' AND (caller_id=p_actor OR listener_id=p_actor) AND (
      (state='ringing' AND expires_at<=clock_timestamp()) OR
      (state='connected' AND least(coalesce(stop_at,accepted_at+interval '45 seconds'),
        coalesce(CASE WHEN media_at IS NOT NULL THEN least(caller_seen_at,listener_seen_at)+interval '15 seconds' END,'infinity'))<=clock_timestamp()))
    ORDER BY id FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM support_private.cash_close(d.id, CASE WHEN d.media_at IS NOT NULL
      THEN least(clock_timestamp(),d.stop_at,least(d.caller_seen_at,d.listener_seen_at)+interval '3 seconds')
      ELSE clock_timestamp() END);
  END LOOP;
END;
$$;

CREATE FUNCTION public.cash_incoming()
RETURNS SETOF public.cash_offers LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='b') THEN RETURN; END IF;
  PERFORM support_private.cash_reap(actor);
  RETURN QUERY SELECT * FROM public.cash_offers WHERE listener_id=actor AND state='ringing'
    AND expires_at>clock_timestamp() ORDER BY expires_at,dispatch_id LIMIT 1;
END;
$$;

CREATE FUNCTION public.cash_start_call(p_media text,p_expected_paisa integer)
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
      AND presence.last_seen>clock_timestamp()-interval '75 seconds' AND NOT support_private.is_blocked(p.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'No listener available'; END IF;
  RETURN d.id;
END;
$$;

CREATE FUNCTION public.cash_answer_call(p_dispatch uuid,p_accept boolean)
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
  UPDATE public.presence SET is_busy=true WHERE user_id=actor AND is_online AND NOT is_busy AND last_seen>clock_timestamp()-interval '75 seconds';
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.calls(caller_id,listener_id) VALUES (d.caller_id,actor) RETURNING id INTO accepted_call;
  UPDATE public.cash_dispatches SET state='connected',listener_id=actor,call_id=accepted_call,accepted_at=clock_timestamp() WHERE id=d.id;
  UPDATE public.cash_offers SET state='closed' WHERE dispatch_id=d.id AND state='ringing';
  RETURN accepted_call;
END;
$$;

CREATE FUNCTION public.cash_confirm_call(p_call uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.cash_dispatches%ROWTYPE; actor uuid:=auth.uid(); started timestamptz; free_left int; balance bigint;
BEGIN
  SELECT * INTO d FROM public.cash_dispatches WHERE call_id=p_call FOR UPDATE;
  IF NOT FOUND OR actor IS NULL OR actor NOT IN (d.caller_id,d.listener_id) THEN RAISE EXCEPTION 'Call access required' USING ERRCODE='42501'; END IF;
  IF d.state='closed' THEN RETURN d.closed_at; END IF;
  IF support_private.is_blocked(d.caller_id) OR support_private.is_blocked(d.listener_id) OR
    least(coalesce(d.stop_at,d.accepted_at+interval '45 seconds'),
      coalesce(CASE WHEN d.media_at IS NOT NULL THEN least(d.caller_seen_at,d.listener_seen_at)+interval '15 seconds' END,'infinity'))<=clock_timestamp() THEN
    PERFORM support_private.cash_close(d.id,least(clock_timestamp(),
      least(d.caller_seen_at,d.listener_seen_at)+interval '3 seconds'));
    RETURN clock_timestamp();
  END IF;
  UPDATE public.cash_dispatches SET caller_ready=caller_ready OR actor=caller_id,
    listener_ready=listener_ready OR actor=listener_id,
    caller_seen_at=CASE WHEN actor=caller_id THEN clock_timestamp() ELSE caller_seen_at END,
    listener_seen_at=CASE WHEN actor=listener_id THEN clock_timestamp() ELSE listener_seen_at END
    WHERE id=d.id RETURNING * INTO d;
  IF d.media_at IS NOT NULL THEN RETURN d.stop_at; END IF;
  IF NOT (d.caller_ready AND d.listener_ready) THEN RETURN NULL; END IF;
  started:=clock_timestamp();
  INSERT INTO public.daily_free_usage(user_id,usage_date,used_seconds)
    VALUES(d.caller_id,(started AT TIME ZONE 'Asia/Dhaka')::date,0) ON CONFLICT DO NOTHING;
  SELECT greatest(0,60-used_seconds) INTO STRICT free_left FROM public.daily_free_usage
    WHERE user_id=d.caller_id AND usage_date=(started AT TIME ZONE 'Asia/Dhaka')::date FOR UPDATE;
  SELECT balance_paisa INTO balance FROM public.cash_wallets WHERE user_id=d.caller_id;
  UPDATE public.cash_dispatches SET media_at=started,free_seconds=free_left,
    stop_at=started+make_interval(secs=>free_left+(coalesce(balance,0)/d.customer_paisa)::double precision*60)
  WHERE id=d.id RETURNING stop_at INTO d.stop_at;
  RETURN d.stop_at;
END;
$$;

CREATE FUNCTION public.cash_end_call(p_id uuid,p_connected boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.cash_dispatches%ROWTYPE; actor uuid:=auth.uid();
BEGIN
  SELECT * INTO d FROM public.cash_dispatches WHERE
    CASE WHEN p_connected THEN call_id=p_id ELSE id=p_id END FOR UPDATE;
  IF NOT FOUND OR actor IS NULL OR NOT (actor=d.caller_id OR coalesce(actor=d.listener_id,false)) THEN
    RAISE EXCEPTION 'Call access required' USING ERRCODE='42501';
  END IF;
  PERFORM support_private.cash_close(d.id, CASE
    WHEN d.media_at IS NOT NULL AND least(d.caller_seen_at,d.listener_seen_at)<clock_timestamp()-interval '15 seconds'
    THEN least(d.caller_seen_at,d.listener_seen_at)+interval '3 seconds'
    ELSE clock_timestamp() END);
END;
$$;

CREATE TABLE support_private.cash_bonus_tiers (
  min_minutes int PRIMARY KEY CHECK(min_minutes BETWEEN 1 AND 46080),
  paisa int NOT NULL CHECK(paisa BETWEEN 1 AND 100000000)
);
CREATE TABLE support_private.cash_bonuses (
  month date NOT NULL,
  listener_id uuid NOT NULL REFERENCES public.profiles(id),
  amount bigint NOT NULL,
  paid_seconds bigint NOT NULL,
  awarded_by uuid NOT NULL REFERENCES public.profiles(id),
  source uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  PRIMARY KEY(month,listener_id)
);

CREATE FUNCTION public.admin_cash_bonus_tiers()
RETURNS TABLE(min_minutes int,paisa int) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT t.min_minutes,t.paisa FROM support_private.cash_bonus_tiers t ORDER BY t.min_minutes;
END;
$$;

CREATE FUNCTION public.admin_cash_set_bonus_tier(p_minutes int,p_paisa int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  IF p_paisa=0 THEN
    DELETE FROM support_private.cash_bonus_tiers WHERE min_minutes=p_minutes;
  ELSE
    INSERT INTO support_private.cash_bonus_tiers VALUES(p_minutes,p_paisa)
      ON CONFLICT(min_minutes) DO UPDATE SET paisa=excluded.paisa;
  END IF;
END;
$$;

CREATE FUNCTION public.admin_cash_bonus_round(p_month date,p_award boolean DEFAULT false)
RETURNS TABLE(user_id uuid,nickname text,paid_seconds bigint,bonus_paisa bigint,awarded boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry record;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  IF p_month IS NULL OR extract(day FROM p_month)<>1 OR p_month>=date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka')::date THEN
    RAISE EXCEPTION 'Select a completed month';
  END IF;
  IF p_award THEN PERFORM pg_advisory_xact_lock(hashtextextended(p_month::text,2)); END IF;
  FOR entry IN
    WITH month_activity AS (
      SELECT session.listener_id,sum(session.paid_seconds)::bigint AS seconds
      FROM public.cash_dispatches session
      WHERE session.closed_at>=p_month::timestamp AT TIME ZONE 'Asia/Dhaka'
        AND session.closed_at<(p_month+interval '1 month') AT TIME ZONE 'Asia/Dhaka' AND session.paid_seconds>0
      GROUP BY session.listener_id
    )
    SELECT a.listener_id AS listener,p.nickname AS name,a.seconds,
      b.source,b.amount AS recorded,t.paisa AS tier
    FROM month_activity a JOIN public.profiles p ON p.id=a.listener_id
    LEFT JOIN support_private.cash_bonuses b ON b.month=p_month AND b.listener_id=a.listener_id
    LEFT JOIN LATERAL (
      SELECT paisa FROM support_private.cash_bonus_tiers WHERE min_minutes<=a.seconds/60
      ORDER BY min_minutes DESC LIMIT 1
    ) t ON true
    ORDER BY a.seconds DESC,a.listener_id
  LOOP
    user_id:=entry.listener; nickname:=entry.name; paid_seconds:=entry.seconds;
    bonus_paisa:=coalesce(entry.recorded,entry.tier,0); awarded:=entry.source IS NOT NULL;
    IF p_award AND NOT awarded AND bonus_paisa>0 THEN
      INSERT INTO support_private.cash_bonuses(month,listener_id,amount,paid_seconds,awarded_by)
        VALUES(p_month,user_id,bonus_paisa,paid_seconds,auth.uid()) RETURNING source INTO entry.source;
      PERFORM support_private.cash_post(user_id,'bonus',bonus_paisa,entry.source,'মাসিক উপহার '||p_month::text);
      awarded:=true;
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE FUNCTION public.admin_cash_summary()
RETURNS TABLE(kind text,paisa bigint) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT l.kind,sum(l.paisa)::bigint FROM public.cash_ledger l
    WHERE l.created_at>=date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka' GROUP BY l.kind
    UNION ALL SELECT 'paid',coalesce(sum(r.paisa),0)::bigint FROM public.cash_requests r
      WHERE r.status='paid' AND r.reviewed_at>=date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka';
END;
$$;

REVOKE ALL ON FUNCTION public.cash_request(uuid,text,bigint,text,text),public.admin_cash_requests(text,int),
  public.admin_review_cash(uuid,text,text,text),public.admin_set_cash_rate(text,int),public.admin_adjust_cash(uuid,uuid,bigint,text),
  public.cash_incoming(),public.cash_start_call(text,int),public.cash_answer_call(uuid,boolean),public.cash_confirm_call(uuid),public.cash_end_call(uuid,boolean),
  public.admin_cash_bonus_tiers(),public.admin_cash_set_bonus_tier(int,int),public.admin_cash_bonus_round(date,boolean),public.admin_cash_summary()
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cash_request(uuid,text,bigint,text,text),public.admin_cash_requests(text,int),
  public.admin_review_cash(uuid,text,text,text),public.admin_set_cash_rate(text,int),public.admin_adjust_cash(uuid,uuid,bigint,text),
  public.cash_incoming(),public.cash_start_call(text,int),public.cash_answer_call(uuid,boolean),public.cash_confirm_call(uuid),public.cash_end_call(uuid,boolean),
  public.admin_cash_bonus_tiers(),public.admin_cash_set_bonus_tier(int,int),public.admin_cash_bonus_round(date,boolean),public.admin_cash_summary()
  TO authenticated;
ALTER PUBLICATION supabase_realtime ADD TABLE public.cash_wallets,public.cash_requests,public.cash_dispatches,public.cash_offers,public.cash_rates;

CREATE FUNCTION public.admin_cash_users(p_search text DEFAULT '',p_group text DEFAULT '',p_offset int DEFAULT 0)
RETURNS TABLE(id uuid,nickname text,role text,is_verified boolean,balance bigint,total_earned bigint,total_spent bigint,matching_count bigint)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT u.id,u.nickname,u.role,u.is_verified,coalesce(w.balance_paisa,0),coalesce(t.earned,0),coalesce(t.spent,0),u.matching_count
  FROM public.admin_list_users(p_search,p_group,p_offset) u LEFT JOIN public.cash_wallets w ON w.user_id=u.id
  LEFT JOIN LATERAL (
    SELECT sum(l.paisa) FILTER(WHERE l.kind IN ('earning','bonus'))::bigint AS earned,
      -sum(l.paisa) FILTER(WHERE l.kind='charge')::bigint AS spent
    FROM public.cash_ledger l WHERE l.user_id=u.id
  ) t ON true;
$$;
REVOKE ALL ON FUNCTION public.admin_cash_users(text,text,int) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_cash_users(text,text,int) TO authenticated;
