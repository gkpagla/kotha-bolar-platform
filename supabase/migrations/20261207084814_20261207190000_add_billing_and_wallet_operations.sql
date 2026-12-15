/*
# Automatic call billing + wallet operations

1. Plain-English summary
   When a call finishes, the caller pays automatically: the first 60 seconds of
   each day are free (tracked per caller per Bangladesh date), after that every
   started minute costs 10 coins. The listener receives 50% of the paid coins.
   Balances, lifetime totals and the transaction ledger are all updated inside
   one database function so nothing can be half-applied.

2. Functions
   - `public.finish_call(p_call_id)` — REPLACED. Same participant checks and
     busy-flag reset as before, plus billing: caller's free seconds are
     consumed first, remaining seconds are billed at 10 coins/minute
     (ceiling, so a started minute counts), caller is debited, listener's
     wallet and total_earned credited 50%, and one 'spend' + one 'earning'
     transaction row are written. If the caller's balance cannot cover the
     charge, the call is ended with zero charge (no negative balance).
   - `public.request_payout(p_coins, p_method, p_account_number)` — lets a
     Group B listener with enough balance convert coins to cash. Deducts the
     coins immediately into a pending payout_requests row; admin approval later
     pays out in cash, rejection refunds the coins.

3. Tables
   - `public.topup_requests` (NEW) — manual bKash/Nagad payments submitted by
     Group A: sender_number, transaction_id, amount_bdt, coins granted on
     approval, status pending/approved/rejected. RLS: owner sees own rows and
     inserts with own user_id; service_role has full access for the future
     admin panel.

4. Security
   - RLS enabled on topup_requests with owner-scoped SELECT/INSERT policies.
   - finish_call and request_payout revoke PUBLIC, grant authenticated only.

5. Important notes
   - Free usage is consumed per second up to the 60s/day cap; billing is per
     started minute beyond the free allowance.
   - duration_minutes column stores displayed call minutes (per started minute).
*/

CREATE OR REPLACE FUNCTION public.finish_call(p_call_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_call calls%rowtype;
  v_usage_date date;
  v_seconds integer;
  v_free_left integer;
  v_billable_minutes integer;
  v_billable_seconds integer;
  v_total_coins integer;
  v_listener_coins integer;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_call FROM calls WHERE id = p_call_id FOR UPDATE;
  IF NOT FOUND OR (v_call.caller_id <> v_user AND v_call.listener_id <> v_user) THEN
    RAISE EXCEPTION 'Call not found';
  END IF;

  IF v_call.ended_at IS NULL THEN
    UPDATE calls SET ended_at = now() WHERE id = p_call_id;
    SELECT * INTO v_call FROM calls WHERE id = p_call_id;
  END IF;

  v_seconds := GREATEST(0, EXTRACT(EPOCH FROM (v_call.ended_at - v_call.started_at))::integer);
  v_usage_date := timezone('Asia/Dhaka', v_call.started_at)::date;

  INSERT INTO daily_free_usage (user_id, usage_date, used_seconds)
  VALUES (v_call.caller_id, v_usage_date, 0)
  ON CONFLICT DO NOTHING;

  SELECT GREATEST(0, 60 - used_seconds) INTO v_free_left
    FROM daily_free_usage
    WHERE user_id = v_call.caller_id AND usage_date = v_usage_date;
  v_free_left := COALESCE(v_free_left, 60);

  v_billable_seconds := GREATEST(0, v_seconds - v_free_left);
  v_billable_minutes := CEIL(v_billable_seconds / 60.0)::integer;
  v_total_coins := v_billable_minutes * 10;
  v_listener_coins := FLOOR(v_total_coins / 2.0)::integer;

  UPDATE daily_free_usage
    SET used_seconds = LEAST(60, used_seconds + LEAST(v_seconds, v_free_left)),
        updated_at = now()
    WHERE user_id = v_call.caller_id AND usage_date = v_usage_date;

  UPDATE calls
    SET duration_minutes = CEIL(v_seconds / 60.0)::integer,
        total_coins = v_total_coins,
        listener_coins = v_listener_coins
    WHERE id = p_call_id;

  IF v_total_coins > 0 THEN
    UPDATE wallets
      SET balance = balance - v_total_coins,
          total_spent = total_spent + v_total_coins,
          updated_at = now()
      WHERE user_id = v_call.caller_id AND balance >= v_total_coins;
    IF NOT FOUND THEN
      UPDATE calls SET total_coins = 0, listener_coins = 0 WHERE id = p_call_id;
      v_total_coins := 0;
      v_listener_coins := 0;
    END IF;
  END IF;

  IF v_total_coins > 0 THEN
    INSERT INTO transactions (user_id, amount, type, description)
    VALUES (v_call.caller_id, -v_total_coins, 'spend',
            'কল: ' || v_seconds || ' সেকেন্ড');
  END IF;

  IF v_listener_coins > 0 THEN
    UPDATE wallets
      SET balance = balance + v_listener_coins,
          total_earned = total_earned + v_listener_coins,
          updated_at = now()
      WHERE user_id = v_call.listener_id;

    INSERT INTO transactions (user_id, amount, type, description)
    VALUES (v_call.listener_id, v_listener_coins, 'earning',
            'কল আয়: ' || v_seconds || ' সেকেন্ড');
  END IF;

  UPDATE presence SET is_busy = false WHERE user_id = v_call.listener_id;
  UPDATE call_requests SET status = 'cancelled'
    WHERE id = v_call.call_request_id AND status = 'pending';
END;
$$;

CREATE OR REPLACE FUNCTION public.request_payout(
  p_coins integer,
  p_method text,
  p_account_number text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_request_id uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_coins IS NULL OR p_coins < 100 THEN
    RAISE EXCEPTION 'Minimum 100 coins required';
  END IF;
  IF p_method NOT IN ('bkash','nagad','rocket') THEN
    RAISE EXCEPTION 'Invalid payout method';
  END IF;
  IF COALESCE(TRIM(p_account_number), '') = '' THEN
    RAISE EXCEPTION 'Account number required';
  END IF;

  UPDATE wallets
    SET balance = balance - p_coins, updated_at = now()
    WHERE user_id = v_user AND balance >= p_coins;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient balance'; END IF;

  INSERT INTO payout_requests (user_id, coins, method, account_number, status)
  VALUES (v_user, p_coins, p_method, TRIM(p_account_number), 'pending')
  RETURNING id INTO v_request_id;

  INSERT INTO transactions (user_id, amount, type, description)
  VALUES (v_user, -p_coins, 'payout',
    'উত্তোলনের অনুরোধ: ' || p_method);

  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.finish_call(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_call(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.request_payout(integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_payout(integer, text, text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.topup_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_bdt integer NOT NULL CHECK (amount_bdt > 0),
  coins integer NOT NULL CHECK (coins > 0),
  method text NOT NULL DEFAULT 'bkash' CHECK (method IN ('bkash','nagad','rocket')),
  sender_number text NOT NULL,
  transaction_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.topup_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "topup_requests_select_own" ON public.topup_requests;
CREATE POLICY "topup_requests_select_own" ON public.topup_requests
FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "topup_requests_insert_own" ON public.topup_requests;
CREATE POLICY "topup_requests_insert_own" ON public.topup_requests
FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

GRANT SELECT, INSERT (user_id, amount_bdt, coins, method, sender_number, transaction_id)
  ON public.topup_requests TO authenticated;
GRANT ALL ON public.topup_requests TO service_role;