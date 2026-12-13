-- Run once during cutover after disabling legacy wallet writes.
-- Approved conversion: one legacy coin = 100 paisa. Existing BDT is additive.
BEGIN;
LOCK TABLE public.wallets, public.cash_wallets IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE IF NOT EXISTS support_private.legacy_wallet_conversion (
  user_id uuid PRIMARY KEY,
  coins bigint NOT NULL CHECK (coins > 0),
  source uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  converted_at timestamptz NOT NULL DEFAULT now()
);
DO $$
DECLARE
  w record;
  source_id uuid;
  before_paisa bigint;
BEGIN
  FOR w IN SELECT user_id, balance FROM public.wallets WHERE balance <> 0 ORDER BY user_id LOOP
    INSERT INTO support_private.legacy_wallet_conversion(user_id, coins)
      VALUES (w.user_id, w.balance) RETURNING source INTO source_id;
    SELECT balance_paisa INTO before_paisa FROM public.cash_wallets WHERE user_id=w.user_id;
    PERFORM support_private.cash_post(w.user_id, 'adjustment', w.balance::bigint * 100,
      source_id, 'Legacy wallet conversion: 1 coin = BDT 1');
    IF (SELECT balance_paisa FROM public.cash_wallets WHERE user_id=w.user_id)
       IS DISTINCT FROM coalesce(before_paisa,0) + w.balance::bigint * 100 THEN
      RAISE EXCEPTION 'Balance reconciliation failed';
    END IF;
    UPDATE public.wallets SET balance=0 WHERE user_id=w.user_id;
  END LOOP;
END;
$$;
COMMIT;
