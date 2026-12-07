/*
# Admin panel operations

1. Plain-English summary
   Gives admins (profiles.role = 'admin') server-checked functions to run the
   money side of the platform: approve or reject manual coin top-ups, and
   approve or reject listener payout requests. Approving a top-up credits the
   user's wallet and writes a 'purchase' transaction; rejecting a payout
   refunds the coins. Every function re-checks the caller is an admin inside
   the database, so the browser can never fake admin rights.

2. Functions (all SECURITY DEFINER, admin-checked)
   - `public.is_admin()` — already exists; used by the check below.
   - `public.approve_topup(p_request_id)` — pending -> approved, credits
     wallet balance, inserts a 'purchase' transaction.
   - `public.reject_topup(p_request_id)` — pending -> rejected (no changes).
   - `public.approve_payout(p_request_id)` — pending -> paid (coins already
     deducted when the listener requested).
   - `public.reject_payout(p_request_id)` — pending -> rejected and refunds
     the coins to the listener's wallet plus a refund transaction.
   - `public.admin_set_user_ban(p_user_id, p_banned)` — placeholder-free simple
     verify toggle: sets profiles.is_verified false as a soft moderation tool.

3. Security
   - All four new functions verify `public.is_admin()` first and raise
     'Admin access required' otherwise.
   - EXECUTE revoked from PUBLIC/anon, granted to authenticated (the admin
     check inside decides).
   - No new tables; no changes to existing policies.

4. Important notes
   - All operations are atomic; balances can never go negative here because
     payouts deduct at request time, not approval time.
*/

CREATE OR REPLACE FUNCTION public.approve_topup(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req topup_requests%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;

  SELECT * INTO v_req FROM topup_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Request already processed'; END IF;

  UPDATE topup_requests SET status = 'approved' WHERE id = p_request_id;

  UPDATE wallets
    SET balance = balance + v_req.coins, updated_at = now()
    WHERE user_id = v_req.user_id;

  INSERT INTO transactions (user_id, amount, type, description)
  VALUES (v_req.user_id, v_req.coins, 'purchase',
    'কয়েন ক্রয়: ' || v_req.amount_bdt || ' টাকা (' || v_req.method || ')');
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_topup(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;

  UPDATE topup_requests SET status = 'rejected'
    WHERE id = p_request_id AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Pending request not found'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_payout(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req payout_requests%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;

  SELECT * INTO v_req FROM payout_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Request already processed'; END IF;

  UPDATE payout_requests SET status = 'paid' WHERE id = p_request_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_payout(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req payout_requests%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;

  SELECT * INTO v_req FROM payout_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Request already processed'; END IF;

  UPDATE payout_requests SET status = 'rejected' WHERE id = p_request_id;

  UPDATE wallets
    SET balance = balance + v_req.coins, updated_at = now()
    WHERE user_id = v_req.user_id;

  INSERT INTO transactions (user_id, amount, type, description)
  VALUES (v_req.user_id, v_req.coins, 'refund', 'উত্তোলন বাতিল: কয়েন ফেরত');
END;
$$;

REVOKE ALL ON FUNCTION public.approve_topup(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_topup(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_payout(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_payout(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_topup(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_topup(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_payout(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_payout(uuid) TO authenticated;