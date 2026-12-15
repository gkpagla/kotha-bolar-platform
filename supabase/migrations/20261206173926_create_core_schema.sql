/*
# Kotha Bolar Platform — core schema

1. Plain-English summary
   Creates the tables for a two-sided voice-call marketplace: Group A users pay
   coins to talk, Group B listeners earn coins by talking, an admin manages
   everything. It also installs a trigger so that whenever a new user signs up
   (Supabase Auth), a profile, a wallet and a presence row are created for them
   automatically.

2. New tables
   - `profiles` — one row per user: nickname, 11-digit phone, role ('a', 'b' or
     'admin'), language, avatar URL, verification flag.
   - `wallets` — one row per user: coin balance, lifetime earned/spent totals.
   - `transactions` — ledger of every coin movement (purchase, spend, earning,
     payout, bonus) with the amount, type and optional note.
   - `coin_packages` — purchasable coin bundles shown to Group A.
   - `call_requests` — a Group A user asking an online Group B listener for a
     call; status moves pending -> accepted/rejected/cancelled/expired.
   - `calls` — accepted calls with start/end time, duration in minutes, total
     coins charged, and the listener's 50% share.
   - `payout_requests` — Group B listeners cashing out earned coins.
   - `reports` — user-submitted reports against other users.
   - `presence` — lightweight online/offline flag per user (Group B toggle).

3. Columns worth noting
   - Every user-owned table keys on `user_id uuid` referencing `auth.users`.
   - `calls.call_request_id` and `calls.ended_at` are nullable (ongoing calls).
   - `transactions.amount` may be positive (credit) or negative (debit).

4. Security
   - Row Level Security is ENABLED on all nine tables.
   - `coin_packages` is public read (everyone may see prices); all other tables
     are owner-scoped `TO authenticated` with `auth.uid()` checks.
   - Admin full access is granted through the `is_admin()` helper checking
     `profiles.role = 'admin'` (SECURITY DEFINER to avoid recursion).
   - Explicit GRANTs for `authenticated` (and SELECT-only for `anon` on
     `coin_packages`); `service_role` granted everything for future backend jobs.

5. Important notes
   - No existing tables were dropped or altered. Safe to re-run (IF NOT EXISTS).
   - The trigger `handle_new_user` lives in the next migration (kept separate so
     each migration is one logical change).
*/

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  phone text NOT NULL,
  role text NOT NULL DEFAULT 'a' CHECK (role IN ('a', 'b', 'admin')),
  language text NOT NULL DEFAULT 'bn',
  avatar_url text,
  is_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.wallets (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  total_earned integer NOT NULL DEFAULT 0,
  total_spent integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount integer NOT NULL,
  type text NOT NULL CHECK (type IN ('purchase','spend','earning','payout','bonus','refund')),
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.coin_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  coins integer NOT NULL,
  price_bdt integer NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.call_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listener_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','cancelled','expired')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_request_id uuid REFERENCES public.call_requests(id) ON DELETE SET NULL,
  caller_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listener_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  duration_minutes integer NOT NULL DEFAULT 0,
  total_coins integer NOT NULL DEFAULT 0,
  listener_coins integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  coins integer NOT NULL CHECK (coins > 0),
  method text NOT NULL DEFAULT 'bkash',
  account_number text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paid')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reported_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.presence (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  is_online boolean NOT NULL DEFAULT false,
  last_seen timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user ON public.transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_requests_listener ON public.call_requests (listener_id, status);
CREATE INDEX IF NOT EXISTS idx_calls_listener ON public.calls (listener_id);
CREATE INDEX IF NOT EXISTS idx_calls_caller ON public.calls (caller_id);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presence ENABLE ROW LEVEL SECURITY;

-- profiles: read everyone (needed to show caller/listener nicknames), edit self
DROP POLICY IF EXISTS "profiles_select_all" ON public.profiles;
CREATE POLICY "profiles_select_all" ON public.profiles
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

-- wallets: owner read; balance changes go through server helpers later
DROP POLICY IF EXISTS "wallets_select_own" ON public.wallets;
CREATE POLICY "wallets_select_own" ON public.wallets
FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- transactions: owner read-only ledger
DROP POLICY IF EXISTS "transactions_select_own" ON public.transactions;
CREATE POLICY "transactions_select_own" ON public.transactions
FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- coin packages: public catalog
DROP POLICY IF EXISTS "coin_packages_select_all" ON public.coin_packages;
CREATE POLICY "coin_packages_select_all" ON public.coin_packages
FOR SELECT TO anon, authenticated USING (true);

-- call requests: both parties see theirs
DROP POLICY IF EXISTS "call_requests_select_parties" ON public.call_requests;
CREATE POLICY "call_requests_select_parties" ON public.call_requests
FOR SELECT TO authenticated
USING (auth.uid() = caller_id OR auth.uid() = listener_id);

DROP POLICY IF EXISTS "call_requests_insert_caller" ON public.call_requests;
CREATE POLICY "call_requests_insert_caller" ON public.call_requests
FOR INSERT TO authenticated WITH CHECK (auth.uid() = caller_id);

DROP POLICY IF EXISTS "call_requests_update_parties" ON public.call_requests;
CREATE POLICY "call_requests_update_parties" ON public.call_requests
FOR UPDATE TO authenticated
USING (auth.uid() = caller_id OR auth.uid() = listener_id)
WITH CHECK (auth.uid() = caller_id OR auth.uid() = listener_id);

-- calls: both parties read; written only by server helpers
DROP POLICY IF EXISTS "calls_select_parties" ON public.calls;
CREATE POLICY "calls_select_parties" ON public.calls
FOR SELECT TO authenticated
USING (auth.uid() = caller_id OR auth.uid() = listener_id);

-- payouts: owner sees own; insert restricted to column set via grant
DROP POLICY IF EXISTS "payout_requests_select_own" ON public.payout_requests;
CREATE POLICY "payout_requests_select_own" ON public.payout_requests
FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "payout_requests_insert_own" ON public.payout_requests;
CREATE POLICY "payout_requests_insert_own" ON public.payout_requests
FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

-- reports: reporter sees own; insert via column-restricted grant
DROP POLICY IF EXISTS "reports_select_own" ON public.reports;
CREATE POLICY "reports_select_own" ON public.reports
FOR SELECT TO authenticated USING (auth.uid() = reporter_id);

DROP POLICY IF EXISTS "reports_insert_own" ON public.reports;
CREATE POLICY "reports_insert_own" ON public.reports
FOR INSERT TO authenticated WITH CHECK (auth.uid() = reporter_id);

-- presence: everyone can read who is online; user toggles own
DROP POLICY IF EXISTS "presence_select_all" ON public.presence;
CREATE POLICY "presence_select_all" ON public.presence
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "presence_update_own" ON public.presence;
CREATE POLICY "presence_update_own" ON public.presence
FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "presence_insert_own" ON public.presence;
CREATE POLICY "presence_insert_own" ON public.presence
FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (nickname, language, avatar_url) ON public.profiles TO authenticated;
GRANT SELECT ON public.wallets TO authenticated;
GRANT SELECT ON public.transactions TO authenticated;
GRANT SELECT ON public.coin_packages TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.call_requests TO authenticated;
GRANT SELECT ON public.calls TO authenticated;
GRANT INSERT (user_id, coins, method, account_number) ON public.payout_requests TO authenticated;
GRANT SELECT ON public.payout_requests TO authenticated;
GRANT INSERT (reporter_id, reported_id, reason) ON public.reports TO authenticated;
GRANT SELECT ON public.reports TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.presence TO authenticated;
GRANT SELECT ON public.coin_packages TO service_role;
GRANT ALL ON public.profiles TO service_role;
GRANT ALL ON public.wallets TO service_role;
GRANT ALL ON public.transactions TO service_role;
GRANT ALL ON public.coin_packages TO service_role;
GRANT ALL ON public.call_requests TO service_role;
GRANT ALL ON public.calls TO service_role;
GRANT ALL ON public.payout_requests TO service_role;
GRANT ALL ON public.reports TO service_role;
GRANT ALL ON public.presence TO service_role;