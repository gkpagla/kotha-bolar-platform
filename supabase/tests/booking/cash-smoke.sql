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
