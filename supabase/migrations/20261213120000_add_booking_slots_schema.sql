/*
  # Booking Slots v1 — additive schema + RLS

  ADDITIVE ONLY. This migration creates new tables for advance ("আগাম")
  session booking. It does not alter, drop or re-create any existing table,
  policy, trigger or function (wallets, transactions, calls, call_requests,
  daily_free_usage, finish_call, request_call ... are untouched).

  NOT APPLIED TO PRODUCTION by the feature branch. Apply to a staging project
  first and review `docs/BOOKING-SLOTS-V1.md`.

  1. New tables
     - booking_settings      single-row feature flag + regular rate mirror
     - booking_slots         Listener free-time windows (no overlap per Listener)
     - bookings              Guest bookings with locked rate and settlement
     - booking_dues          outstanding Listener no-show penalty (per Listener)
     - booking_ledger        every money movement (integer paisa) caused by a booking
     - booking_due_recoveries  due recovered from any Listener earning (decision 002)
     - booking_audit_log     append-only audit history

  2. Integrity
     - Overlapping slots of one Listener are rejected by an exclusion constraint.
     - Active bookings of one Listener can never overlap and always keep the
       mandatory 1-minute gap (exclusion constraint on [starts_at, buffer_ends_at)).
     - One Guest can never hold two overlapping active bookings.
     - (guest_id, client_request_id) is unique → duplicate submits are idempotent.
     - Refund + Listener earning can never exceed the reserved fee.

  3. Security
     - RLS enabled on every new table. Clients get SELECT only on their own
       rows (admins see all). ALL writes go through SECURITY DEFINER functions
       defined in the next migration, which re-check every rule.
*/

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- Settings (single row). All money is integer paisa (BOOKING-DECISION-009:
-- no coins). Rates follow the Admin regular audio/video rates (decision 008)
-- and have NO default (decision 011 interim): the Admin sets them before the
-- feature can be enabled. Changing these values never changes the instant-call
-- rules, and confirmed bookings keep the rate locked on the booking row.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  feature_enabled boolean NOT NULL DEFAULT false,
  audio_rate_paisa integer CHECK (audio_rate_paisa > 0),
  video_rate_paisa integer CHECK (video_rate_paisa > 0),
  listener_share_percent integer NOT NULL DEFAULT 50
    CHECK (listener_share_percent BETWEEN 0 AND 100),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.booking_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Listener availability slots
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listener_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  mode_offer text NOT NULL DEFAULT 'audio' CHECK (mode_offer IN ('audio', 'audio_video')),
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_slots_min_length CHECK (ends_at - starts_at >= interval '10 minutes'),
  CONSTRAINT booking_slots_whole_minutes CHECK (
    EXTRACT(SECOND FROM starts_at) = 0 AND EXTRACT(SECOND FROM ends_at) = 0
  ),
  CONSTRAINT booking_slots_no_overlap EXCLUDE USING gist (
    listener_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
);

CREATE INDEX IF NOT EXISTS booking_slots_listener_time_idx
  ON public.booking_slots (listener_id, starts_at);
CREATE INDEX IF NOT EXISTS booking_slots_open_idx
  ON public.booking_slots (starts_at) WHERE is_enabled;

-- ---------------------------------------------------------------------------
-- Bookings
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL REFERENCES public.booking_slots(id) ON DELETE RESTRICT,
  guest_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listener_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_request_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  -- ends_at + 1 minute gap; maintained by trigger (timestamptz + interval is
  -- not immutable, so it cannot be used directly inside the constraint).
  buffer_ends_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes >= 10),
  mode text NOT NULL CHECK (mode IN ('audio', 'video')),
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN (
    'pending', 'confirmed', 'waiting', 'running',
    'completed', 'cancelled', 'refunded', 'no_show'
  )),
  -- Rate locked at confirmation (rule 17)
  guest_rate_paisa integer NOT NULL CHECK (guest_rate_paisa > 0),
  -- Exact Listener minute rate (paisa, 2 decimals); earnings round once, half-up.
  listener_rate_paisa numeric(12,2) NOT NULL CHECK (listener_rate_paisa >= 0),
  fee_paisa integer NOT NULL CHECK (fee_paisa > 0),
  reserved_paisa integer NOT NULL DEFAULT 0 CHECK (reserved_paisa >= 0),
  -- Session facts
  listener_checked_in_at timestamptz,
  guest_joined_at timestamptz,
  session_started_at timestamptz,
  guest_audio_at timestamptz,
  listener_audio_at timestamptz,
  paired_at timestamptz,
  paired_time interval NOT NULL DEFAULT interval '0 seconds',
  session_ended_at timestamptz,
  connected_seconds integer CHECK (connected_seconds >= 0),
  end_reason text CHECK (end_reason IN (
    'time_up', 'guest_left_early', 'listener_left_early',
    'technical_failure_verified', 'admin_cancelled'
  )),
  -- Settlement (written exactly once by _booking_settle)
  no_show_party text CHECK (no_show_party IN ('listener', 'guest')),
  billed_minutes integer NOT NULL DEFAULT 0 CHECK (billed_minutes >= 0),  -- Guest, started minutes
  paid_seconds integer NOT NULL DEFAULT 0 CHECK (paid_seconds >= 0),      -- Listener, connected seconds
  refunded_minutes integer NOT NULL DEFAULT 0 CHECK (refunded_minutes >= 0),
  refund_paisa integer NOT NULL DEFAULT 0 CHECK (refund_paisa >= 0),
  listener_earning_paisa integer NOT NULL DEFAULT 0 CHECK (listener_earning_paisa >= 0),
  due_recovered_paisa integer NOT NULL DEFAULT 0 CHECK (due_recovered_paisa >= 0),
  platform_revenue_paisa integer NOT NULL DEFAULT 0 CHECK (platform_revenue_paisa >= 0),
  penalty_paisa integer NOT NULL DEFAULT 0 CHECK (penalty_paisa >= 0),
  penalty_deducted_paisa integer NOT NULL DEFAULT 0 CHECK (penalty_deducted_paisa >= 0),
  penalty_due_paisa integer NOT NULL DEFAULT 0 CHECK (penalty_due_paisa >= 0),
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT bookings_guest_not_listener CHECK (guest_id <> listener_id),
  CONSTRAINT bookings_duration_matches CHECK (ends_at - starts_at = make_interval(mins => duration_minutes)),
  CONSTRAINT bookings_whole_minutes CHECK (EXTRACT(SECOND FROM starts_at) = 0),
  CONSTRAINT bookings_fee_matches CHECK (fee_paisa = guest_rate_paisa * duration_minutes),
  -- Refund protection: money paid out can never exceed what was reserved.
  CONSTRAINT bookings_refund_protection CHECK (
    refund_paisa + listener_earning_paisa <= reserved_paisa
    AND refund_paisa <= fee_paisa
  ),
  CONSTRAINT bookings_penalty_split CHECK (penalty_deducted_paisa + penalty_due_paisa = penalty_paisa),
  CONSTRAINT bookings_unique_client_request UNIQUE (guest_id, client_request_id),
  -- Rule 2: active bookings of one Listener keep a 1-minute gap.
  CONSTRAINT bookings_listener_gap EXCLUDE USING gist (
    listener_id WITH =,
    tstzrange(starts_at, buffer_ends_at, '[)') WITH &&
  ) WHERE (status IN ('pending', 'confirmed', 'waiting', 'running')),
  -- Duplicate protection: a Guest cannot hold two overlapping active bookings.
  CONSTRAINT bookings_guest_no_overlap EXCLUDE USING gist (
    guest_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status IN ('pending', 'confirmed', 'waiting', 'running'))
);

CREATE INDEX IF NOT EXISTS bookings_guest_idx ON public.bookings (guest_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS bookings_listener_idx ON public.bookings (listener_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS bookings_slot_idx ON public.bookings (slot_id);
CREATE INDEX IF NOT EXISTS bookings_open_idx ON public.bookings (starts_at)
  WHERE settled_at IS NULL AND status IN ('confirmed', 'waiting', 'running');

CREATE OR REPLACE FUNCTION public._bookings_set_buffer()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.buffer_ends_at := NEW.ends_at + interval '1 minute';
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bookings_set_buffer ON public.bookings;
CREATE TRIGGER bookings_set_buffer
BEFORE INSERT OR UPDATE OF ends_at, status, starts_at ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public._bookings_set_buffer();

-- ---------------------------------------------------------------------------
-- Listener dues (unpaid no-show penalty)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_dues (
  listener_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  due_paisa integer NOT NULL DEFAULT 0 CHECK (due_paisa >= 0),
  total_penalty_paisa integer NOT NULL DEFAULT 0 CHECK (total_penalty_paisa >= 0),
  total_recovered_paisa integer NOT NULL DEFAULT 0 CHECK (total_recovered_paisa >= 0),
  -- BOOKING-DECISION-002: earnings credited after this moment recover the due.
  due_since timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Ledger of money movements (paisa) caused by bookings. user_id NULL = platform.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN (
    'reserve', 'extension_reserve', 'refund', 'technical_refund', 'listener_earning', 'due_recovery',
    'penalty_deducted', 'penalty_due', 'platform_revenue', 'platform_penalty'
  )),
  amount_paisa integer NOT NULL CHECK (amount_paisa >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- At most one refund and one earning row per booking (refund protection).
CREATE UNIQUE INDEX IF NOT EXISTS booking_ledger_single_refund
  ON public.booking_ledger (booking_id) WHERE kind = 'refund';
CREATE UNIQUE INDEX IF NOT EXISTS booking_ledger_single_technical_refund
  ON public.booking_ledger (booking_id) WHERE kind = 'technical_refund';
CREATE UNIQUE INDEX IF NOT EXISTS booking_ledger_single_earning
  ON public.booking_ledger (booking_id) WHERE kind = 'listener_earning';
CREATE INDEX IF NOT EXISTS booking_ledger_user_idx ON public.booking_ledger (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- BOOKING-DECISION-002: unpaid no-show penalties are recovered from ALL future
-- Listener earnings, including regular instant-call earnings. finish_call is
-- not changed: earning transactions are scanned afterwards and each one is
-- processed at most once (unique transaction_id).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_due_recoveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listener_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL UNIQUE,
  source text NOT NULL CHECK (source IN ('booking', 'instant_call')),
  earning_paisa integer NOT NULL CHECK (earning_paisa >= 0),
  recovered_paisa integer NOT NULL CHECK (recovered_paisa >= 0 AND recovered_paisa <= earning_paisa),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_due_recoveries_listener_idx
  ON public.booking_due_recoveries (listener_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Audit history (append-only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_audit_log (
  id bigserial PRIMARY KEY,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE CASCADE,
  slot_id uuid REFERENCES public.booking_slots(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('guest', 'listener', 'admin', 'system')),
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS booking_audit_booking_idx ON public.booking_audit_log (booking_id, created_at);
CREATE INDEX IF NOT EXISTS booking_audit_slot_idx ON public.booking_audit_log (slot_id, created_at);

-- ---------------------------------------------------------------------------
-- RLS: read-only for clients; all writes via SECURITY DEFINER functions.
-- ---------------------------------------------------------------------------
ALTER TABLE public.booking_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_dues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_due_recoveries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.booking_settings, public.booking_slots, public.bookings,
  public.booking_dues, public.booking_ledger, public.booking_audit_log,
  public.booking_due_recoveries FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.booking_settings, public.booking_slots,
  public.bookings, public.booking_dues, public.booking_ledger, public.booking_audit_log,
  public.booking_due_recoveries FROM authenticated;
GRANT SELECT ON public.booking_settings, public.booking_slots, public.bookings,
  public.booking_dues, public.booking_ledger, public.booking_audit_log,
  public.booking_due_recoveries TO authenticated;

DROP POLICY IF EXISTS "Booking settings readable" ON public.booking_settings;
CREATE POLICY "Booking settings readable" ON public.booking_settings
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Slots visible to owner, admin, or when open" ON public.booking_slots;
CREATE POLICY "Slots visible to owner, admin, or when open" ON public.booking_slots
FOR SELECT TO authenticated USING (
  listener_id = auth.uid()
  OR public.is_admin()
  OR (is_enabled AND ends_at > now())
);

DROP POLICY IF EXISTS "Bookings visible to participants and admin" ON public.bookings;
CREATE POLICY "Bookings visible to participants and admin" ON public.bookings
FOR SELECT TO authenticated USING (
  guest_id = auth.uid() OR listener_id = auth.uid() OR public.is_admin()
);

DROP POLICY IF EXISTS "Dues visible to listener and admin" ON public.booking_dues;
CREATE POLICY "Dues visible to listener and admin" ON public.booking_dues
FOR SELECT TO authenticated USING (listener_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Ledger visible to owner and admin" ON public.booking_ledger;
CREATE POLICY "Ledger visible to owner and admin" ON public.booking_ledger
FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Due recoveries visible to listener and admin" ON public.booking_due_recoveries;
CREATE POLICY "Due recoveries visible to listener and admin" ON public.booking_due_recoveries
FOR SELECT TO authenticated USING (listener_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Audit visible to participants and admin" ON public.booking_audit_log;
CREATE POLICY "Audit visible to participants and admin" ON public.booking_audit_log
FOR SELECT TO authenticated USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = booking_audit_log.booking_id
      AND (b.guest_id = auth.uid() OR b.listener_id = auth.uid())
  )
  OR EXISTS (
    SELECT 1 FROM public.booking_slots s
    WHERE s.id = booking_audit_log.slot_id AND s.listener_id = auth.uid()
  )
);
