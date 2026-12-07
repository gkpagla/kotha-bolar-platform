ALTER TABLE public.topup_requests
  ADD COLUMN package_id uuid REFERENCES public.coin_packages(id) ON DELETE SET NULL,
  ADD COLUMN package_name text,
  ALTER COLUMN method DROP NOT NULL,
  ALTER COLUMN sender_number DROP NOT NULL,
  ALTER COLUMN transaction_id DROP NOT NULL;

REVOKE INSERT, UPDATE, DELETE ON public.topup_requests FROM PUBLIC, anon, authenticated;
REVOKE INSERT (user_id, amount_bdt, coins, method, sender_number, transaction_id)
  ON public.topup_requests FROM authenticated;
DROP POLICY IF EXISTS topup_requests_insert_own ON public.topup_requests;

CREATE FUNCTION public.start_topup_chat(p_package_id uuid)
RETURNS SETOF public.topup_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  buyer uuid := auth.uid();
  package public.coin_packages%ROWTYPE;
  request public.topup_requests%ROWTYPE;
BEGIN
  IF buyer IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = buyer AND role = 'a'
  ) THEN
    RAISE EXCEPTION 'Buyer access required';
  END IF;

  SELECT * INTO STRICT package FROM public.coin_packages
    WHERE id = p_package_id AND is_active;

  -- Serialize repeated taps and concurrent retries for the same buyer.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(buyer::text, 0));

  SELECT * INTO request FROM public.topup_requests
    WHERE user_id = buyer AND package_id = p_package_id AND status = 'pending'
    ORDER BY created_at DESC LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.topup_requests (user_id, package_id, package_name, amount_bdt, coins, method)
      VALUES (buyer, package.id, package.name, package.price_bdt, package.coins, NULL)
      RETURNING * INTO request;

    INSERT INTO public.topup_messages (topup_id, sender_id, body)
      VALUES (request.id, buyer, pg_catalog.format(
        'প্যাকেজ: %s | কয়েন: %s | মূল্য: ৳%s | রিকোয়েস্ট: %s',
        request.package_name, request.coins, request.amount_bdt, request.id
      ));
  END IF;

  RETURN NEXT request;
END;
$$;

REVOKE ALL ON FUNCTION public.start_topup_chat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_topup_chat(uuid) TO authenticated;

-- Keep prior approvals and prevent reuse of a verified payment reference.
CREATE INDEX topup_approved_payment_reference
  ON public.topup_requests (method, upper(btrim(transaction_id)))
  WHERE status = 'approved' AND transaction_id IS NOT NULL;

REVOKE EXECUTE ON FUNCTION public.approve_topup(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.approve_topup(p_request_id uuid, p_method text, p_transaction_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  request public.topup_requests%ROWTYPE;
  payment_reference text := upper(btrim(p_transaction_id));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('bkash', 'nagad', 'rocket')
      OR payment_reference IS NULL OR payment_reference !~ '^[A-Z0-9]{4,40}$' THEN
    RAISE EXCEPTION 'Valid payment reference required';
  END IF;

  SELECT * INTO STRICT request FROM public.topup_requests
    WHERE id = p_request_id FOR UPDATE;
  IF request.status <> 'pending' THEN
    RAISE EXCEPTION 'Request already processed';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('topup:' || p_method || ':' || payment_reference, 0)
  );
  IF EXISTS (
    SELECT 1 FROM public.topup_requests
      WHERE status = 'approved' AND method = p_method
        AND upper(btrim(transaction_id)) = payment_reference
  ) THEN
    RAISE EXCEPTION 'Payment reference already used';
  END IF;

  UPDATE public.wallets SET balance = balance + request.coins, updated_at = now()
    WHERE user_id = request.user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wallet not found';
  END IF;

  INSERT INTO public.transactions (user_id, amount, type, description)
    VALUES (request.user_id, request.coins, 'purchase',
      'কয়েন ক্রয়: ' || request.amount_bdt || ' টাকা (' || p_method || ')');

  UPDATE public.topup_requests
    SET status = 'approved', method = p_method, transaction_id = payment_reference
    WHERE id = request.id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_topup(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_topup(uuid, text, text) TO authenticated;

DROP POLICY topup_messages_insert_parties ON public.topup_messages;
CREATE POLICY topup_messages_insert_parties ON public.topup_messages
FOR INSERT TO authenticated
WITH CHECK (
  auth.uid() = sender_id AND EXISTS (
    SELECT 1 FROM public.topup_requests t
      WHERE t.id = topup_id AND t.status = 'pending'
        AND (t.user_id = auth.uid() OR public.is_admin())
  )
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public' AND tablename = 'topup_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.topup_requests;
  END IF;
END;
$$;
