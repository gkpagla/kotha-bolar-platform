CREATE TABLE support_private.call_meter (
  call_id uuid PRIMARY KEY REFERENCES public.calls(id) ON DELETE CASCADE,
  caller_connected boolean NOT NULL DEFAULT false,
  listener_connected boolean NOT NULL DEFAULT false,
  media_started_at timestamptz,
  stop_at timestamptz
);

CREATE FUNCTION public.confirm_call_media(p_call_id uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  session_call public.calls%ROWTYPE;
  meter support_private.call_meter%ROWTYPE;
  start_time timestamptz;
  free_seconds integer;
  available_coins integer;
BEGIN
  SELECT * INTO session_call FROM public.calls WHERE id=p_call_id FOR UPDATE;
  IF NOT FOUND OR actor IS NULL OR actor NOT IN (session_call.caller_id,session_call.listener_id) THEN
    RAISE EXCEPTION 'Call not found' USING ERRCODE='42501';
  END IF;
  IF session_call.ended_at IS NOT NULL THEN RETURN session_call.ended_at; END IF;
  IF support_private.is_blocked(session_call.caller_id) OR support_private.is_blocked(session_call.listener_id) THEN
    RETURN clock_timestamp();
  END IF;
  INSERT INTO support_private.call_meter(call_id,caller_connected,listener_connected)
    VALUES (p_call_id,actor=session_call.caller_id,actor=session_call.listener_id)
  ON CONFLICT (call_id) DO UPDATE SET
    caller_connected=support_private.call_meter.caller_connected OR excluded.caller_connected,
    listener_connected=support_private.call_meter.listener_connected OR excluded.listener_connected
  RETURNING * INTO meter;
  IF meter.stop_at IS NOT NULL THEN RETURN meter.stop_at; END IF;
  IF NOT (meter.caller_connected AND meter.listener_connected) THEN RETURN NULL; END IF;

  start_time := clock_timestamp();
  SELECT greatest(0,60-used_seconds) INTO free_seconds FROM public.daily_free_usage
    WHERE user_id=session_call.caller_id AND usage_date=(start_time AT TIME ZONE 'Asia/Dhaka')::date;
  SELECT balance INTO available_coins FROM public.wallets WHERE user_id=session_call.caller_id;
  UPDATE support_private.call_meter
    SET media_started_at=start_time, stop_at=start_time + make_interval(secs => coalesce(free_seconds,60)::double precision + (coalesce(available_coins,0)/10)::double precision*60)
    WHERE call_id=p_call_id RETURNING stop_at INTO meter.stop_at;
  RETURN meter.stop_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_call(p_call_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  session_call public.calls%ROWTYPE;
  meter support_private.call_meter%ROWTYPE;
  end_time timestamptz := clock_timestamp();
  usage_day date;
  elapsed integer := 0;
  free_left integer;
  caller_balance integer;
  charged integer := 0;
  earned integer := 0;
BEGIN
  SELECT * INTO session_call FROM public.calls WHERE id=p_call_id FOR UPDATE;
  IF NOT FOUND OR actor IS NULL OR actor NOT IN (session_call.caller_id,session_call.listener_id) THEN
    RAISE EXCEPTION 'Call not found' USING ERRCODE='42501';
  END IF;
  IF session_call.ended_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO meter FROM support_private.call_meter WHERE call_id=p_call_id;

  IF meter.media_started_at IS NOT NULL THEN
    elapsed := greatest(0,ceil(extract(epoch FROM (least(end_time,meter.stop_at)-meter.media_started_at)))::integer);
    usage_day := (meter.media_started_at AT TIME ZONE 'Asia/Dhaka')::date;
    INSERT INTO public.daily_free_usage(user_id,usage_date,used_seconds)
      VALUES(session_call.caller_id,usage_day,0) ON CONFLICT DO NOTHING;
    SELECT greatest(0,60-used_seconds) INTO STRICT free_left FROM public.daily_free_usage
      WHERE user_id=session_call.caller_id AND usage_date=usage_day FOR UPDATE;
    UPDATE public.daily_free_usage SET used_seconds=used_seconds+least(elapsed,free_left), updated_at=end_time
      WHERE user_id=session_call.caller_id AND usage_date=usage_day;
    PERFORM 1 FROM public.wallets WHERE user_id IN (session_call.caller_id,session_call.listener_id)
      ORDER BY user_id FOR UPDATE;
    SELECT balance INTO caller_balance FROM public.wallets WHERE user_id=session_call.caller_id;
    IF caller_balance IS NOT NULL AND EXISTS(SELECT 1 FROM public.wallets WHERE user_id=session_call.listener_id) THEN
      charged := 10*least((greatest(elapsed-free_left,0)+59)/60,caller_balance/10);
      earned := charged/2;
    END IF;
    IF charged>0 THEN
      UPDATE public.wallets SET balance=balance-charged,total_spent=total_spent+charged,updated_at=end_time WHERE user_id=session_call.caller_id;
      UPDATE public.wallets SET balance=balance+earned,total_earned=total_earned+earned,updated_at=end_time WHERE user_id=session_call.listener_id;
      INSERT INTO public.transactions(user_id,amount,type,description) VALUES
        (session_call.caller_id,-charged,'spend','কল চার্জ: ' || p_call_id::text),
        (session_call.listener_id,earned,'earning','কল আয়: ' || p_call_id::text);
    END IF;
  ELSE
    -- Existing clients and calls that never confirmed media do not incur charges.
    elapsed := greatest(0,ceil(extract(epoch FROM (end_time-session_call.started_at)))::integer);
  END IF;

  UPDATE public.calls SET ended_at=end_time,duration_minutes=(elapsed+59)/60,total_coins=charged,listener_coins=earned WHERE id=p_call_id;
  UPDATE public.presence SET is_busy=false WHERE user_id=session_call.listener_id;
  UPDATE public.call_requests SET status='cancelled' WHERE id=session_call.call_request_id AND status='pending';
END;
$$;

CREATE FUNCTION support_private.next_payout_day(p_day date)
RETURNS date LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN extract(day FROM p_day)<=10 THEN date_trunc('month',p_day::timestamp)::date+9
    WHEN extract(day FROM p_day)<=20 THEN date_trunc('month',p_day::timestamp)::date+19
    WHEN extract(day FROM p_day)<=30 THEN least(
      date_trunc('month',p_day::timestamp)::date+29,
      (date_trunc('month',p_day::timestamp)+interval '1 month - 1 day')::date
    )
    ELSE (date_trunc('month',p_day::timestamp)+interval '1 month')::date+9
  END;
$$;

CREATE FUNCTION public.next_withdrawal_date()
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT support_private.next_payout_day((now() AT TIME ZONE 'Asia/Dhaka')::date);
$$;

ALTER TABLE public.payout_requests ADD COLUMN reserved_transaction_id uuid UNIQUE REFERENCES public.transactions(id);
CREATE TABLE support_private.payout_review_log (
  payout_id uuid PRIMARY KEY REFERENCES public.payout_requests(id),
  actor_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('paid','rejected')),
  method text NOT NULL,
  reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (method,reference)
);

CREATE OR REPLACE FUNCTION public.request_payout(p_coins integer, p_method text, p_account_number text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  request_id uuid;
  debit_id uuid;
  account text := btrim(p_account_number);
BEGIN
  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = actor AND role = 'b') THEN
    RAISE EXCEPTION 'Listener access required' USING ERRCODE = '42501';
  END IF;
  IF support_private.is_blocked(actor) THEN RAISE EXCEPTION 'Account blocked' USING ERRCODE = '42501'; END IF;
  IF p_coins IS NULL OR p_coins < 100 OR p_method IS NULL OR p_method NOT IN ('bkash','nagad','rocket')
    OR account IS NULL OR account !~ '^[0-9]{6,20}$' THEN RAISE EXCEPTION 'Invalid withdrawal request'; END IF;

  UPDATE public.wallets SET balance = balance - p_coins, updated_at = now()
    WHERE user_id = actor AND balance >= p_coins;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient balance'; END IF;
  INSERT INTO public.payout_requests (user_id, coins, method, account_number)
    VALUES (actor, p_coins, p_method, account) RETURNING id INTO request_id;
  INSERT INTO public.transactions (user_id, amount, type, description)
    VALUES (actor, -p_coins, 'payout', 'উত্তোলনের রিকোয়েস্ট') RETURNING id INTO debit_id;
  UPDATE public.payout_requests SET reserved_transaction_id=debit_id WHERE id=request_id;
  RETURN request_id;
END;
$$;


CREATE FUNCTION public.admin_earnings_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  from_date timestamptz := date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka';
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  RETURN (
    SELECT jsonb_build_object('paid_calls',count(*) FILTER (WHERE total_coins>0),
      'collected',coalesce(sum(total_coins),0),'listener',coalesce(sum(listener_coins),0),
      'platform',coalesce(sum(total_coins-listener_coins),0))
    FROM public.calls WHERE ended_at>=from_date
  );
END;
$$;

CREATE FUNCTION public.admin_payout_queue(p_status text DEFAULT 'pending',p_offset integer DEFAULT 0)
RETURNS TABLE (id uuid,user_id uuid,nickname text,coins integer,method text,account_number text,status text,
  due_date date,reserved boolean,mature boolean,reference text,matching_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  RETURN QUERY
    SELECT q.id,q.user_id,p.nickname,q.coins,q.method,q.account_number,q.status,
      days.due_date,q.reserved_transaction_id IS NOT NULL,
      days.due_date <= (now() AT TIME ZONE 'Asia/Dhaka')::date,review.reference,count(*) OVER ()
    FROM public.payout_requests q JOIN public.profiles p ON p.id=q.user_id
    LEFT JOIN support_private.payout_review_log review ON review.payout_id=q.id
    CROSS JOIN LATERAL (SELECT support_private.next_payout_day((q.created_at AT TIME ZONE 'Asia/Dhaka')::date) AS due_date) days
    WHERE q.status=p_status ORDER BY days.due_date,q.created_at,q.id
    LIMIT 25 OFFSET greatest(coalesce(p_offset,0),0);
END;
$$;

CREATE FUNCTION public.admin_review_payout(p_id uuid,p_status text,p_reference text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  request public.payout_requests%ROWTYPE;
  payment_reference text := upper(btrim(p_reference));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('paid','rejected') THEN RAISE EXCEPTION 'Invalid status'; END IF;
  SELECT * INTO STRICT request FROM public.payout_requests WHERE id=p_id FOR UPDATE;
  IF request.status <> 'pending' THEN RAISE EXCEPTION 'Request already processed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=request.reserved_transaction_id AND user_id=request.user_id AND type='payout' AND amount=-request.coins) THEN
    RAISE EXCEPTION 'Unreconciled wallet reservation';
  END IF;

  IF p_status='paid' THEN
    IF support_private.next_payout_day((request.created_at AT TIME ZONE 'Asia/Dhaka')::date) > (now() AT TIME ZONE 'Asia/Dhaka')::date THEN
      RAISE EXCEPTION 'Payout is not due';
    END IF;
    IF payment_reference IS NULL OR payment_reference !~ '^[A-Z0-9]{4,40}$' THEN RAISE EXCEPTION 'Valid payment reference required'; END IF;
  ELSE
    payment_reference := NULL;
    UPDATE public.wallets SET balance=balance+request.coins,updated_at=now() WHERE user_id=request.user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Wallet not found'; END IF;
    INSERT INTO public.transactions(user_id,amount,type,description)
      VALUES(request.user_id,request.coins,'refund','উত্তোলন বাতিল: ' || p_id::text);
  END IF;

  INSERT INTO support_private.payout_review_log(payout_id,actor_id,status,method,reference)
    VALUES (request.id,auth.uid(),p_status,request.method,payment_reference);
  UPDATE public.payout_requests SET status=p_status WHERE id=p_id;
  PERFORM support_private.post(request.user_id,NULL,'withdrawal',
    CASE WHEN p_status='paid' THEN 'উত্তোলনের টাকা পরিশোধ করা হয়েছে।'
         ELSE 'উত্তোলন বাতিল হয়েছে। কয়েন ওয়ালেটে ফেরত গেছে।' END,
    'payout_review:' || p_id::text);
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_call_media(uuid),public.finish_call(uuid),public.next_withdrawal_date(),
  public.admin_earnings_summary(),public.admin_payout_queue(text,integer),public.admin_review_payout(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_call_media(uuid),public.finish_call(uuid),public.next_withdrawal_date(),
  public.admin_earnings_summary(),public.admin_payout_queue(text,integer),public.admin_review_payout(uuid,text,text) TO authenticated;
