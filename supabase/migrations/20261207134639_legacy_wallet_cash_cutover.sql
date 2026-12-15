CREATE TABLE IF NOT EXISTS support_private.legacy_cash_conversion (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id),
  legacy_coins bigint NOT NULL CHECK (legacy_coins > 0),
  converted_paisa bigint NOT NULL CHECK (converted_paisa = legacy_coins * 100),
  source uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  converted_at timestamptz NOT NULL DEFAULT now()
);

DO $cutover$
DECLARE
  entry support_private.legacy_cash_conversion%ROWTYPE;
  signature text;
  legacy_function regprocedure;
BEGIN
  SET LOCAL lock_timeout = '5s';
  LOCK TABLE public.wallets, public.topup_requests, public.payout_requests, public.call_requests, public.calls
    IN SHARE ROW EXCLUSIVE MODE;

  IF EXISTS (SELECT 1 FROM public.topup_requests WHERE status = 'pending') OR
     EXISTS (SELECT 1 FROM public.payout_requests WHERE status IN ('pending','approved')) OR
     EXISTS (SELECT 1 FROM public.call_requests WHERE status='pending' AND created_at>now()-interval '1 minute') OR
     EXISTS (
       SELECT 1 FROM public.calls c WHERE c.ended_at IS NULL AND c.started_at>now()-interval '5 minutes'
         AND NOT EXISTS (SELECT 1 FROM public.cash_dispatches d WHERE d.call_id=c.id)
     ) THEN
    RAISE EXCEPTION 'The legacy wallet or call queue is still active';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.wallets w JOIN support_private.legacy_cash_conversion x ON x.user_id=w.user_id
    WHERE w.balance>0
  ) THEN
    RAISE EXCEPTION 'Unexpected legacy credit after conversion';
  END IF;

  FOR entry IN
    INSERT INTO support_private.legacy_cash_conversion(user_id,legacy_coins,converted_paisa)
      SELECT w.user_id,w.balance,w.balance::bigint*100 FROM public.wallets w WHERE w.balance>0
      RETURNING *
  LOOP
    PERFORM support_private.cash_post(entry.user_id,'adjustment',entry.converted_paisa,entry.source,
      'পুরোনো ওয়ালেট রূপান্তর · ১ কয়েন = ৳১');
    UPDATE public.wallets SET balance=0,updated_at=now() WHERE user_id=entry.user_id;
  END LOOP;

  -- Archive legacy data and disable old authenticated mutations after the cash rollout.
  FOREACH signature IN ARRAY ARRAY[
    'public.admin_credit_user(uuid,integer,text,uuid)', 'public.admin_review_payout(uuid,text,text)',
    'public.approve_topup(uuid,text,text)', 'public.reject_topup(uuid)', 'public.start_topup_chat(uuid)',
    'public.request_payout(integer,text,text)', 'public.request_call(uuid,text)',
    'public.respond_call(uuid,boolean)', 'public.cancel_call_request(uuid)',
    'public.confirm_call_media(uuid)', 'public.finish_call(uuid)'
  ] LOOP
    legacy_function:=to_regprocedure(signature);
    IF legacy_function IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated',legacy_function);
    END IF;
  END LOOP;
END
$cutover$;
