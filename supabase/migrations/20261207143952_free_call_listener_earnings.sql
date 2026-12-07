CREATE OR REPLACE FUNCTION support_private.cash_close(p_id uuid,p_when timestamptz)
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
    IF free_used > 0 THEN
      UPDATE public.daily_free_usage SET used_seconds=60,updated_at=p_when
        WHERE user_id=d.caller_id AND usage_date=(d.media_at AT TIME ZONE 'Asia/Dhaka')::date;
    END IF;
    SELECT balance_paisa INTO available FROM public.cash_wallets WHERE user_id=d.caller_id FOR UPDATE;
    paid:=least(paid::bigint,(coalesce(available,0)/d.customer_paisa)*60)::int;
    charge:=((paid+59)/60)::bigint*d.customer_paisa;
    -- Pay for free time from the platform share. Round once per call.
    earning:=((free_used::bigint+paid)*d.listener_paisa+30)/60;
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
