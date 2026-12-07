BEGIN;
REVOKE EXECUTE ON FUNCTION public.confirm_call_media(uuid), public.next_withdrawal_date(), public.admin_earnings_summary(), public.admin_payout_queue(text,integer), public.admin_review_payout(uuid,text,text) FROM authenticated;
CREATE OR REPLACE FUNCTION public.finish_call(p_call_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_call calls%rowtype;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  select * into v_call from calls where id = p_call_id for update;
  if not found or (v_call.caller_id <> v_user and v_call.listener_id <> v_user) then
    raise exception 'Call not found';
  end if;
  if v_call.ended_at is null then
    update calls set ended_at = now(),
      duration_minutes = greatest(0, ceil(extract(epoch from (now() - started_at)) / 60.0)::integer)
    where id = p_call_id;
  end if;
  update presence set is_busy = false where user_id = v_call.listener_id;
  update call_requests set status = 'cancelled'
   where id = v_call.call_request_id and status = 'pending';
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_payout(p_coins integer, p_method text, p_account_number text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  request_id uuid;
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
    VALUES (actor, -p_coins, 'payout', 'উত্তোলনের রিকোয়েস্ট');
  RETURN request_id;
END;
$function$;
COMMIT;
