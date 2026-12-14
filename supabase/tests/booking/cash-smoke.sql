BEGIN;
DO $$
DECLARE
  actor uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users(id) VALUES(actor);
  INSERT INTO public.profiles(id,nickname,phone,role,is_verified)
    VALUES(actor,'Booking fixture','01700001111','a',true) ON CONFLICT DO NOTHING;
  PERFORM support_private.cash_post(actor,'deposit',5000,gen_random_uuid(),'fixture');
  PERFORM public._booking_wallet_debit(actor,5000,'booking',true);
  IF public._booking_wallet_lock(actor) <> 0 THEN RAISE EXCEPTION 'debit'; END IF;
  BEGIN
    PERFORM public._booking_wallet_debit(actor,1,'overdraft',true);
    RAISE EXCEPTION 'overdraft accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'INSUFFICIENT_BALANCE' THEN RAISE; END IF;
  END;
  PERFORM public._booking_wallet_credit(actor,1000,'refund','refund');
  PERFORM public._booking_wallet_credit(actor,750,'earning','earning');
  IF public._booking_wallet_lock(actor) <> 1750 OR
     (SELECT sum(paisa) FROM public.cash_ledger WHERE user_id=actor) <> 1750 THEN
    RAISE EXCEPTION 'ledger mismatch';
  END IF;
END $$;
ROLLBACK;

BEGIN;
DO $$
DECLARE
  g uuid := gen_random_uuid();
  l uuid := gen_random_uuid();
  req uuid := gen_random_uuid();
  t timestamptz := date_trunc('minute',now()) + interval '1 hour';
  s uuid;
  b uuid;
  balance_before bigint;
BEGIN
  INSERT INTO auth.users(id) VALUES(g),(l);
  INSERT INTO profiles(id,nickname,phone,role,is_verified) VALUES
    (g,'Guest fixture','01700001112','a',true),(l,'Listener fixture','01700001113','b',true);
  UPDATE booking_settings SET feature_enabled=true;
  PERFORM support_private.cash_post(g,'deposit',10000,gen_random_uuid(),'fixture');
  PERFORM set_config('request.jwt.claims',json_build_object('sub',l,'role','authenticated')::text,true);
  s:=create_booking_slot(t,t+interval '1 hour','audio_video');
  PERFORM set_config('request.jwt.claims',json_build_object('sub',g,'role','authenticated')::text,true);
  b:=create_booking(s,t,10,'audio',req);
  IF create_booking(s,t,10,'audio',req) IS DISTINCT FROM b OR _booking_wallet_lock(g)<>5000 THEN
    RAISE EXCEPTION 'duplicate booking or wrong price';
  END IF;
  UPDATE bookings SET starts_at=date_trunc('minute',now())-interval '10 minutes',ends_at=date_trunc('minute',now()),
    listener_checked_in_at=date_trunc('minute',now())-interval '10 minutes',guest_joined_at=date_trunc('minute',now())-interval '10 minutes',
    session_started_at=date_trunc('minute',now())-interval '61 seconds',paired_time=interval '61 seconds',status='running' WHERE id=b;
  PERFORM settle_booking(b);
  IF _booking_wallet_lock(l)<>254 OR (SELECT connected_seconds FROM bookings WHERE id=b)<>61 THEN
    RAISE EXCEPTION 'wrong listener earnings';
  END IF;
  balance_before:=_booking_wallet_lock(g);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',g,'role','authenticated')::text,true);
  b:=create_booking(s,t,10,'audio',gen_random_uuid());
  UPDATE bookings SET starts_at=date_trunc('minute',now())-interval '1 minute',
    ends_at=date_trunc('minute',now())+interval '9 minutes',
    listener_checked_in_at=date_trunc('minute',now())-interval '1 minute',
    guest_joined_at=date_trunc('minute',now())-interval '1 minute',status='waiting' WHERE id=b;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',l,'role','authenticated')::text,true);
  PERFORM booking_end_session(b);
  IF (SELECT settled_at IS NULL FROM bookings WHERE id=b) OR _booking_wallet_lock(g)<>balance_before
    OR _booking_wallet_lock(l)<>254 THEN
    RAISE EXCEPTION 'pre-media listener hangup must settle with a full refund and no extra earnings';
  END IF;
END $$;
ROLLBACK;
