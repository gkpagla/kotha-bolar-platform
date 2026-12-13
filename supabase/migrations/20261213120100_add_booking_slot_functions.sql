/*
  # Booking Slots v1 — atomic booking, refund, penalty and settlement functions

  ADDITIVE ONLY. New functions; no existing function (request_call,
  respond_call, finish_call, approve_topup, ...) is replaced or modified.
  Regular instant calls keep their current rules.

  Every client-callable function is SECURITY DEFINER, re-checks the caller
  (auth.uid() + profile role), locks the rows it changes (FOR UPDATE) and runs
  in a single transaction, so a failure anywhere rolls back every wallet,
  ledger and booking change together.

  Error messages are stable machine codes (e.g. SLOT_TAKEN) that the web
  client maps to Bangla text.

  Locked business rules implemented here:
   1  minimum 10 minutes                       create_booking
   2  1-minute gap                             bookings_listener_gap constraint
   3–5 fixed start/end, setup inside window    settlement uses starts_at/ends_at only
   6  late Listener → proportional refund      _booking_settle
   7  Listener paid for connected time only    _booking_settle
   8–9 Guest early exit → no refund            _booking_settle
   10 extension only if next 10 min are free   booking_extend
   11 Guests cannot touch others' bookings     participant checks everywhere
   13 Listener no-show after 5 min, 10% penalty, due + recovery
   14 Guest absent → no Listener penalty
   15 verified technical failure → unused time refund
   16–17 regular rate, locked on the booking
*/

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._booking_audit(
  p_booking_id uuid,
  p_slot_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_action text,
  p_details jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO booking_audit_log (booking_id, slot_id, actor_id, actor_role, action, details)
  VALUES (p_booking_id, p_slot_id, p_actor_id, p_actor_role, p_action, COALESCE(p_details, '{}'::jsonb));
$$;

/** Role of the caller relative to a booking: guest / listener / admin, else error. */
CREATE OR REPLACE FUNCTION public._booking_participant_role(p_booking public.bookings, p_user uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF p_booking.guest_id = p_user THEN RETURN 'guest'; END IF;
  IF p_booking.listener_id = p_user THEN RETURN 'listener'; END IF;
  IF EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'admin') THEN RETURN 'admin'; END IF;
  RAISE EXCEPTION 'BOOKING_NOT_FOUND';
END;
$$;

/** True when called by the platform itself (no end-user JWT): cron / service role. */
CREATE OR REPLACE FUNCTION public._booking_is_system()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  -- session_user is 'authenticator' for every API request, so only direct
  -- database sessions (pg_cron, SQL editor) or a service-role JWT qualify.
  SELECT auth.uid() IS NULL AND (
    session_user IN ('postgres', 'supabase_admin')
    OR COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
  );
$$;

/**
 * Settles one booking exactly once. Idempotent: a settled booking is returned
 * untouched, so concurrent or repeated calls can never double-refund or
 * double-pay (refund protection, together with the table constraints).
 */
CREATE OR REPLACE FUNCTION public._booking_settle(
  p_booking_id uuid,
  p_reason text,
  p_actor_id uuid,
  p_actor_role text
)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b bookings%rowtype;
  v_now timestamptz := now();
  v_reason text;
  v_penalty integer := 0;
  v_balance integer;
  v_deducted integer := 0;
  v_due integer := 0;
  v_delay integer := 0;
  v_serviceable integer;
  v_end timestamptz;
  v_seconds integer := 0;
  v_paid integer := 0;
  v_refund_min integer := 0;
  v_refund integer := 0;
  v_earning integer := 0;
  v_existing_due integer := 0;
  v_recovered integer := 0;
  v_credit integer := 0;
  v_txn uuid;
  v_platform integer := 0;
  v_status text;
  v_party text := NULL;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF b.settled_at IS NOT NULL THEN RETURN b; END IF;
  IF b.status NOT IN ('confirmed', 'waiting', 'running') THEN
    RAISE EXCEPTION 'BOOKING_NOT_SETTLEABLE';
  END IF;

  v_reason := COALESCE(p_reason, b.end_reason, 'time_up');

  -- Rule 13: Listener did not check in within 5 minutes of the fixed start.
  IF b.listener_checked_in_at IS NULL OR b.listener_checked_in_at > b.starts_at + interval '5 minutes' THEN
    IF v_now < b.starts_at + interval '5 minutes' THEN
      RAISE EXCEPTION 'NOT_YET_SETTLEABLE';
    END IF;

    v_penalty := (b.fee_coins * 10 + 50) / 100;           -- 10%, rounded half up
    SELECT balance INTO v_balance FROM wallets WHERE user_id = b.listener_id FOR UPDATE;
    v_deducted := LEAST(GREATEST(COALESCE(v_balance, 0), 0), v_penalty);
    v_due := v_penalty - v_deducted;
    v_refund := b.reserved_coins;                           -- full refund to Guest

    IF v_refund > 0 THEN
      UPDATE wallets SET balance = balance + v_refund,
                         total_spent = GREATEST(0, total_spent - v_refund),
                         updated_at = v_now
        WHERE user_id = b.guest_id;
      INSERT INTO transactions (user_id, amount, type, description)
        VALUES (b.guest_id, v_refund, 'refund', 'আগাম বুকিং রিফান্ড: Listener উপস্থিত হননি');
      INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
        VALUES (b.id, b.guest_id, 'refund', v_refund);
    END IF;

    IF v_deducted > 0 THEN
      UPDATE wallets SET balance = balance - v_deducted, updated_at = v_now
        WHERE user_id = b.listener_id;
      INSERT INTO transactions (user_id, amount, type, description)
        VALUES (b.listener_id, -v_deducted, 'spend', 'আগাম বুকিং নো-শো জরিমানা');
      INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
        VALUES (b.id, b.listener_id, 'penalty_deducted', v_deducted);
      INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
        VALUES (b.id, NULL, 'platform_penalty', v_deducted);
    END IF;

    INSERT INTO booking_dues (listener_id, due_coins, total_penalty_coins)
      VALUES (b.listener_id, v_due, v_penalty)
      ON CONFLICT (listener_id) DO UPDATE
        SET due_coins = booking_dues.due_coins + EXCLUDED.due_coins,
            total_penalty_coins = booking_dues.total_penalty_coins + EXCLUDED.total_penalty_coins,
            due_since = CASE
              WHEN booking_dues.due_coins > 0 THEN booking_dues.due_since
              WHEN EXCLUDED.due_coins > 0 THEN v_now
              ELSE NULL END,
            updated_at = v_now;
    -- Fresh row: start recovering from earnings credited after now.
    UPDATE booking_dues SET due_since = v_now
      WHERE listener_id = b.listener_id AND due_coins > 0 AND due_since IS NULL;
    IF v_due > 0 THEN
      INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
        VALUES (b.id, b.listener_id, 'penalty_due', v_due);
    END IF;

    UPDATE bookings SET
      status = 'no_show',
      no_show_party = 'listener',
      end_reason = COALESCE(end_reason, v_reason),
      connected_seconds = 0,
      paid_minutes = 0,
      refunded_minutes = duration_minutes,
      refund_coins = v_refund,
      listener_earning_coins = 0,
      platform_revenue_coins = 0,
      penalty_coins = v_penalty,
      penalty_deducted_coins = v_deducted,
      penalty_due_coins = v_due,
      settled_at = v_now
    WHERE id = b.id
    RETURNING * INTO b;

    PERFORM _booking_audit(b.id, b.slot_id, p_actor_id, p_actor_role, 'listener_no_show',
      jsonb_build_object('refund', v_refund, 'penalty', v_penalty,
                         'penalty_deducted', v_deducted, 'penalty_due', v_due));
    RETURN b;
  END IF;

  -- Listener checked in. Rule 6: late minutes are refunded proportionally.
  v_delay := LEAST(b.duration_minutes,
    CEIL(GREATEST(0, EXTRACT(EPOCH FROM (b.listener_checked_in_at - b.starts_at))) / 60.0)::integer);
  v_serviceable := b.duration_minutes - v_delay;

  IF b.session_started_at IS NULL THEN
    IF v_now < b.ends_at AND v_reason NOT IN ('technical_failure_verified', 'guest_left_early') THEN
      RAISE EXCEPTION 'NOT_YET_SETTLEABLE';
    END IF;
    IF b.guest_joined_at IS NULL AND v_reason = 'time_up' THEN
      v_party := 'guest';                                   -- Rule 14: no Listener penalty
    END IF;
    v_paid := 0;
  ELSE
    -- Rules 3–5: end is fixed; setup time inside the window is simply not paid.
    v_end := LEAST(COALESCE(b.session_ended_at, b.ends_at), b.ends_at, v_now);
    IF v_now < b.ends_at AND b.session_ended_at IS NULL
       AND v_reason NOT IN ('technical_failure_verified') THEN
      RAISE EXCEPTION 'NOT_YET_SETTLEABLE';
    END IF;
    v_seconds := GREATEST(0, EXTRACT(EPOCH FROM (v_end - GREATEST(b.session_started_at, b.starts_at)))::integer);
    v_paid := LEAST(v_serviceable, v_seconds / 60);         -- Rule 7: whole connected minutes
  END IF;

  v_refund_min := v_delay;                                  -- Rules 8–9: Guest exit adds nothing
  IF v_party = 'guest' THEN
    v_refund_min := 0;                                      -- BOOKING-DECISION-003: no refund
  END IF;
  IF v_reason IN ('technical_failure_verified', 'listener_left_early') THEN
    v_refund_min := b.duration_minutes - v_paid;            -- Rule 15
  END IF;

  v_refund := LEAST(b.reserved_coins, v_refund_min * b.guest_rate_coins);
  v_earning := v_paid * b.listener_rate_coins;
  v_platform := b.reserved_coins - v_refund - v_earning;
  IF v_platform < 0 THEN RAISE EXCEPTION 'SETTLEMENT_INVARIANT'; END IF;

  IF v_refund > 0 THEN
    UPDATE wallets SET balance = balance + v_refund,
                       total_spent = GREATEST(0, total_spent - v_refund),
                       updated_at = v_now
      WHERE user_id = b.guest_id;
    INSERT INTO transactions (user_id, amount, type, description)
      VALUES (b.guest_id, v_refund, 'refund', 'আগাম বুকিং আংশিক রিফান্ড: ' || v_refund_min || ' মিনিট');
    INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
      VALUES (b.id, b.guest_id, 'refund', v_refund);
  END IF;

  IF v_earning > 0 THEN
    -- Rule 13: outstanding due is recovered from future booking earnings first.
    SELECT due_coins INTO v_existing_due FROM booking_dues WHERE listener_id = b.listener_id FOR UPDATE;
    v_recovered := LEAST(COALESCE(v_existing_due, 0), v_earning);
    v_credit := v_earning - v_recovered;
    IF v_recovered > 0 THEN
      UPDATE booking_dues SET due_coins = due_coins - v_recovered,
                              total_recovered_coins = total_recovered_coins + v_recovered,
                              due_since = CASE WHEN due_coins - v_recovered > 0 THEN due_since END,
                              updated_at = v_now
        WHERE listener_id = b.listener_id;
      INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
        VALUES (b.id, b.listener_id, 'due_recovery', v_recovered);
    END IF;
    INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
      VALUES (b.id, b.listener_id, 'listener_earning', v_earning);
    IF v_credit > 0 THEN
      UPDATE wallets SET balance = balance + v_credit,
                         total_earned = total_earned + v_credit,
                         updated_at = v_now
        WHERE user_id = b.listener_id;
      INSERT INTO transactions (user_id, amount, type, description)
        VALUES (b.listener_id, v_credit, 'earning', 'আগাম বুকিং আয়: ' || v_paid || ' মিনিট')
        RETURNING id INTO v_txn;
      -- Already net of inline recovery: never scan this earning again.
      INSERT INTO booking_due_recoveries (listener_id, transaction_id, source, earning_coins, recovered_coins)
        VALUES (b.listener_id, v_txn, 'booking', v_credit, 0);
    END IF;
  END IF;

  IF v_platform > 0 THEN
    INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
      VALUES (b.id, NULL, 'platform_revenue', v_platform);
  END IF;

  v_status := CASE
    WHEN v_party = 'guest' THEN 'no_show'
    WHEN v_reason = 'technical_failure_verified' AND v_refund > 0 THEN 'refunded'
    ELSE 'completed'
  END;

  UPDATE bookings SET
    status = v_status,
    no_show_party = v_party,
    end_reason = COALESCE(end_reason, v_reason),
    session_ended_at = COALESCE(session_ended_at, CASE WHEN session_started_at IS NOT NULL THEN v_end END),
    connected_seconds = v_seconds,
    paid_minutes = v_paid,
    refunded_minutes = v_refund_min,
    refund_coins = v_refund,
    listener_earning_coins = v_earning,
    due_recovered_coins = v_recovered,
    platform_revenue_coins = v_platform,
    settled_at = v_now
  WHERE id = b.id
  RETURNING * INTO b;

  PERFORM _booking_audit(b.id, b.slot_id, p_actor_id, p_actor_role, 'settled',
    jsonb_build_object('status', v_status, 'reason', v_reason, 'late_minutes', v_delay,
                       'paid_minutes', v_paid, 'refund', v_refund, 'listener_earning', v_earning,
                       'due_recovered', v_recovered, 'platform', v_platform));
  RETURN b;
END;
$$;

-- ---------------------------------------------------------------------------
-- Listener: slots
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_booking_slot(
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_mode_offer text DEFAULT 'audio'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_id uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = v_user AND role = 'b') THEN
    RAISE EXCEPTION 'LISTENER_ONLY';
  END IF;
  IF NOT (SELECT feature_enabled FROM booking_settings WHERE id) THEN
    RAISE EXCEPTION 'BOOKING_DISABLED';
  END IF;
  IF p_starts_at IS NULL OR p_ends_at IS NULL OR p_ends_at <= p_starts_at THEN
    RAISE EXCEPTION 'SLOT_INVALID_RANGE';
  END IF;
  IF date_trunc('minute', p_starts_at) <> p_starts_at OR date_trunc('minute', p_ends_at) <> p_ends_at THEN
    RAISE EXCEPTION 'SLOT_NOT_WHOLE_MINUTES';
  END IF;
  IF p_ends_at - p_starts_at < interval '10 minutes' THEN RAISE EXCEPTION 'SLOT_TOO_SHORT'; END IF;
  IF p_ends_at - p_starts_at > interval '12 hours' THEN RAISE EXCEPTION 'SLOT_TOO_LONG'; END IF;
  IF p_starts_at < now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
  IF p_starts_at > now() + interval '60 days' THEN RAISE EXCEPTION 'SLOT_TOO_FAR'; END IF;
  IF p_mode_offer IS NULL OR p_mode_offer NOT IN ('audio', 'audio_video') THEN
    RAISE EXCEPTION 'SLOT_INVALID_MODE';
  END IF;

  BEGIN
    INSERT INTO booking_slots (listener_id, starts_at, ends_at, mode_offer)
      VALUES (v_user, p_starts_at, p_ends_at, p_mode_offer)
      RETURNING id INTO v_id;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'SLOT_OVERLAP';
  END;

  PERFORM _booking_audit(NULL, v_id, v_user, 'listener', 'slot_created',
    jsonb_build_object('starts_at', p_starts_at, 'ends_at', p_ends_at, 'mode_offer', p_mode_offer));
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_booking_slot(
  p_slot_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_mode_offer text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  s booking_slots%rowtype;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO s FROM booking_slots WHERE id = p_slot_id FOR UPDATE;
  IF NOT FOUND OR s.listener_id <> v_user THEN RAISE EXCEPTION 'SLOT_NOT_FOUND'; END IF;
  IF p_starts_at IS NULL OR p_ends_at IS NULL OR p_ends_at <= p_starts_at THEN
    RAISE EXCEPTION 'SLOT_INVALID_RANGE';
  END IF;
  IF date_trunc('minute', p_starts_at) <> p_starts_at OR date_trunc('minute', p_ends_at) <> p_ends_at THEN
    RAISE EXCEPTION 'SLOT_NOT_WHOLE_MINUTES';
  END IF;
  IF p_ends_at - p_starts_at < interval '10 minutes' THEN RAISE EXCEPTION 'SLOT_TOO_SHORT'; END IF;
  IF p_ends_at - p_starts_at > interval '12 hours' THEN RAISE EXCEPTION 'SLOT_TOO_LONG'; END IF;
  IF p_starts_at <> s.starts_at AND p_starts_at < now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
  IF p_mode_offer IS NULL OR p_mode_offer NOT IN ('audio', 'audio_video') THEN
    RAISE EXCEPTION 'SLOT_INVALID_MODE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM bookings
    WHERE slot_id = s.id AND status IN ('pending', 'confirmed', 'waiting', 'running')
      AND (starts_at < p_starts_at OR ends_at > p_ends_at)
  ) THEN
    RAISE EXCEPTION 'SLOT_EXCLUDES_BOOKING';
  END IF;
  IF p_mode_offer = 'audio' AND EXISTS (
    SELECT 1 FROM bookings
    WHERE slot_id = s.id AND mode = 'video' AND status IN ('pending', 'confirmed', 'waiting', 'running')
  ) THEN
    RAISE EXCEPTION 'SLOT_HAS_VIDEO_BOOKING';
  END IF;

  BEGIN
    UPDATE booking_slots
      SET starts_at = p_starts_at, ends_at = p_ends_at, mode_offer = p_mode_offer, updated_at = now()
      WHERE id = s.id;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'SLOT_OVERLAP';
  END;

  PERFORM _booking_audit(NULL, s.id, v_user, 'listener', 'slot_updated',
    jsonb_build_object('from', jsonb_build_object('starts_at', s.starts_at, 'ends_at', s.ends_at, 'mode_offer', s.mode_offer),
                       'to', jsonb_build_object('starts_at', p_starts_at, 'ends_at', p_ends_at, 'mode_offer', p_mode_offer)));
END;
$$;

/** Disabling hides the slot from new bookings; confirmed bookings stay fixed. */
CREATE OR REPLACE FUNCTION public.set_booking_slot_enabled(p_slot_id uuid, p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  s booking_slots%rowtype;
  v_role text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO s FROM booking_slots WHERE id = p_slot_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_NOT_FOUND'; END IF;
  IF s.listener_id = v_user THEN
    v_role := 'listener';
  ELSIF is_admin() THEN
    v_role := 'admin';
  ELSE
    RAISE EXCEPTION 'SLOT_NOT_FOUND';
  END IF;
  UPDATE booking_slots SET is_enabled = COALESCE(p_enabled, false), updated_at = now() WHERE id = s.id;
  PERFORM _booking_audit(NULL, s.id, v_user, v_role,
    CASE WHEN p_enabled THEN 'slot_enabled' ELSE 'slot_disabled' END, '{}'::jsonb);
END;
$$;

-- ---------------------------------------------------------------------------
-- Guest: booking (full fee reservation, atomic)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_booking(
  p_slot_id uuid,
  p_starts_at timestamptz,
  p_duration_minutes integer,
  p_mode text,
  p_client_request_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_settings booking_settings%rowtype;
  s booking_slots%rowtype;
  v_existing uuid;
  v_end timestamptz;
  v_guest_rate integer;
  v_listener_rate integer;
  v_fee integer;
  v_id uuid;
  v_constraint text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = v_user AND role = 'a') THEN
    RAISE EXCEPTION 'GUEST_ONLY';
  END IF;
  IF p_client_request_id IS NULL THEN RAISE EXCEPTION 'CLIENT_REQUEST_ID_REQUIRED'; END IF;

  -- Idempotency: a retried submit returns the booking it already created.
  SELECT id INTO v_existing FROM bookings
    WHERE guest_id = v_user AND client_request_id = p_client_request_id;
  IF FOUND THEN RETURN v_existing; END IF;

  SELECT * INTO v_settings FROM booking_settings WHERE id FOR SHARE;
  IF NOT v_settings.feature_enabled THEN RAISE EXCEPTION 'BOOKING_DISABLED'; END IF;
  IF p_duration_minutes IS NULL OR p_duration_minutes < 10 THEN RAISE EXCEPTION 'BOOKING_TOO_SHORT'; END IF;
  IF p_duration_minutes > 240 THEN RAISE EXCEPTION 'BOOKING_TOO_LONG'; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('audio', 'video') THEN RAISE EXCEPTION 'BOOKING_INVALID_MODE'; END IF;
  IF p_starts_at IS NULL OR date_trunc('minute', p_starts_at) <> p_starts_at THEN
    RAISE EXCEPTION 'BOOKING_NOT_WHOLE_MINUTES';
  END IF;

  -- Serialises concurrent bookings on the same slot (the exclusion constraint
  -- is the final guard across slots).
  SELECT * INTO s FROM booking_slots WHERE id = p_slot_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SLOT_NOT_FOUND'; END IF;
  IF NOT s.is_enabled THEN RAISE EXCEPTION 'SLOT_DISABLED'; END IF;
  IF s.listener_id = v_user THEN RAISE EXCEPTION 'SELF_BOOKING'; END IF;

  v_end := p_starts_at + make_interval(mins => p_duration_minutes);
  IF p_starts_at < s.starts_at OR v_end > s.ends_at THEN RAISE EXCEPTION 'OUTSIDE_SLOT'; END IF;
  IF p_starts_at <= now() THEN RAISE EXCEPTION 'BOOKING_IN_PAST'; END IF;
  IF p_mode = 'video' AND s.mode_offer <> 'audio_video' THEN RAISE EXCEPTION 'MODE_UNAVAILABLE'; END IF;

  -- Rules 16–17: regular rate, locked on the row.
  v_guest_rate := CASE WHEN p_mode = 'video' THEN v_settings.video_rate_coins ELSE v_settings.audio_rate_coins END;
  v_listener_rate := (v_guest_rate * v_settings.listener_share_percent) / 100;
  v_fee := v_guest_rate * p_duration_minutes;

  BEGIN
    INSERT INTO bookings (
      slot_id, guest_id, listener_id, client_request_id, starts_at, ends_at, buffer_ends_at,
      duration_minutes, mode, status, guest_rate_coins, listener_rate_coins, fee_coins, reserved_coins
    ) VALUES (
      s.id, v_user, s.listener_id, p_client_request_id, p_starts_at, v_end, v_end + interval '1 minute',
      p_duration_minutes, p_mode, 'confirmed', v_guest_rate, v_listener_rate, v_fee, v_fee
    ) RETURNING id INTO v_id;
  EXCEPTION
    WHEN exclusion_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'bookings_guest_no_overlap' THEN
        RAISE EXCEPTION 'GUEST_ALREADY_BOOKED';
      END IF;
      RAISE EXCEPTION 'SLOT_TAKEN';
    WHEN unique_violation THEN
      RAISE EXCEPTION 'DUPLICATE_REQUEST';
  END;

  -- Full fee reservation. Fails (and rolls everything back) when balance is short.
  UPDATE wallets
    SET balance = balance - v_fee, total_spent = total_spent + v_fee, updated_at = now()
    WHERE user_id = v_user AND balance >= v_fee;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;

  INSERT INTO transactions (user_id, amount, type, description)
    VALUES (v_user, -v_fee, 'spend', 'আগাম বুকিং রিজার্ভ: ' || p_duration_minutes || ' মিনিট');
  INSERT INTO booking_ledger (booking_id, user_id, kind, coins) VALUES (v_id, v_user, 'reserve', v_fee);
  PERFORM _booking_audit(v_id, s.id, v_user, 'guest', 'booking_confirmed',
    jsonb_build_object('starts_at', p_starts_at, 'ends_at', v_end, 'mode', p_mode,
                       'guest_rate', v_guest_rate, 'listener_rate', v_listener_rate, 'fee', v_fee));
  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Session lifecycle
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booking_listener_check_in(p_booking_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_user IS NULL OR b.listener_id <> v_user THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF b.settled_at IS NOT NULL OR b.status NOT IN ('confirmed', 'waiting', 'running') THEN
    RAISE EXCEPTION 'BOOKING_CLOSED';
  END IF;
  IF b.listener_checked_in_at IS NOT NULL THEN RETURN; END IF;
  IF now() < b.starts_at - interval '5 minutes' THEN RAISE EXCEPTION 'CHECKIN_TOO_EARLY'; END IF;
  IF now() > b.starts_at + interval '5 minutes' THEN RAISE EXCEPTION 'CHECKIN_WINDOW_CLOSED'; END IF;
  UPDATE bookings SET listener_checked_in_at = now(),
                      status = CASE WHEN status = 'confirmed' THEN 'waiting' ELSE status END
    WHERE id = b.id;
  PERFORM _booking_audit(b.id, b.slot_id, v_user, 'listener', 'listener_checked_in',
    jsonb_build_object('late_seconds', GREATEST(0, EXTRACT(EPOCH FROM (now() - b.starts_at))::integer)));
END;
$$;

CREATE OR REPLACE FUNCTION public.booking_guest_join(p_booking_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_user IS NULL OR b.guest_id <> v_user THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF b.settled_at IS NOT NULL OR b.status NOT IN ('confirmed', 'waiting', 'running') THEN
    RAISE EXCEPTION 'BOOKING_CLOSED';
  END IF;
  IF b.guest_joined_at IS NOT NULL THEN RETURN; END IF;
  IF now() < b.starts_at - interval '5 minutes' THEN RAISE EXCEPTION 'JOIN_TOO_EARLY'; END IF;
  IF now() >= b.ends_at THEN RAISE EXCEPTION 'BOOKING_CLOSED'; END IF;
  UPDATE bookings SET guest_joined_at = now(),
                      status = CASE WHEN status = 'confirmed' THEN 'waiting' ELSE status END
    WHERE id = b.id;
  PERFORM _booking_audit(b.id, b.slot_id, v_user, 'guest', 'guest_joined', '{}'::jsonb);
END;
$$;

/** Both sides present and media connected: service time starts counting. */
CREATE OR REPLACE FUNCTION public.booking_mark_connected(p_booking_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
  v_role text;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  v_role := _booking_participant_role(b, v_user);
  IF v_role = 'admin' THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF b.settled_at IS NOT NULL OR b.status NOT IN ('waiting', 'running') THEN RAISE EXCEPTION 'BOOKING_CLOSED'; END IF;
  IF b.listener_checked_in_at IS NULL OR b.guest_joined_at IS NULL THEN RAISE EXCEPTION 'PARTICIPANT_MISSING'; END IF;
  IF now() < b.starts_at THEN RAISE EXCEPTION 'SESSION_NOT_STARTED'; END IF;
  IF now() >= b.ends_at THEN RAISE EXCEPTION 'BOOKING_CLOSED'; END IF;
  IF b.session_started_at IS NOT NULL THEN RETURN; END IF;
  UPDATE bookings SET session_started_at = now(), status = 'running' WHERE id = b.id;
  PERFORM _booking_audit(b.id, b.slot_id, v_user, v_role, 'session_connected', '{}'::jsonb);
END;
$$;

/** Ends the session (fixed end time never moves) and settles atomically. */
CREATE OR REPLACE FUNCTION public.booking_end_session(p_booking_id uuid)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
  v_role text;
  v_reason text;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  v_role := _booking_participant_role(b, v_user);
  IF v_role = 'admin' THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF b.settled_at IS NOT NULL THEN RETURN b; END IF;
  IF b.status NOT IN ('waiting', 'running') THEN RAISE EXCEPTION 'BOOKING_CLOSED'; END IF;

  IF now() >= b.ends_at THEN
    v_reason := 'time_up';
  ELSIF v_role = 'guest' THEN
    v_reason := 'guest_left_early';
  ELSE
    v_reason := 'listener_left_early';
  END IF;

  IF b.session_started_at IS NOT NULL THEN
    UPDATE bookings SET session_ended_at = LEAST(now(), b.ends_at), end_reason = v_reason WHERE id = b.id;
  ELSE
    UPDATE bookings SET end_reason = v_reason WHERE id = b.id;
  END IF;
  PERFORM _booking_audit(b.id, b.slot_id, v_user, v_role, 'session_ended', jsonb_build_object('reason', v_reason));

  IF v_reason = 'listener_left_early' AND b.session_started_at IS NULL THEN
    -- Nothing served yet; settle as unused time refund once the window closes.
    RETURN (SELECT x FROM bookings x WHERE x.id = b.id);
  END IF;
  RETURN _booking_settle(b.id, v_reason, v_user, v_role);
END;
$$;

/** Rule 10: +10 minutes only when the next 10 minutes (and gap) are free. */
CREATE OR REPLACE FUNCTION public.booking_extend(p_booking_id uuid, p_client_request_id uuid DEFAULT NULL)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
  v_cost integer;
  v_new_end timestamptz;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_user IS NULL OR b.guest_id <> v_user THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF NOT (SELECT feature_enabled FROM booking_settings WHERE id) THEN RAISE EXCEPTION 'BOOKING_DISABLED'; END IF;
  IF b.settled_at IS NOT NULL OR b.status <> 'running' THEN RAISE EXCEPTION 'BOOKING_CLOSED'; END IF;
  IF now() < b.ends_at - interval '2 minutes' OR now() >= b.ends_at THEN
    RAISE EXCEPTION 'EXTENSION_NOT_OPEN';
  END IF;

  v_new_end := b.ends_at + interval '10 minutes';
  IF NOT EXISTS (
    SELECT 1 FROM booking_slots
    WHERE listener_id = b.listener_id AND is_enabled
      AND starts_at <= b.ends_at AND ends_at >= v_new_end
      AND (mode_offer = 'audio_video' OR b.mode = 'audio')
  ) THEN
    RAISE EXCEPTION 'EXTENSION_OUTSIDE_AVAILABILITY';
  END IF;

  v_cost := b.guest_rate_coins * 10;                       -- locked rate
  BEGIN
    UPDATE bookings SET
      ends_at = v_new_end,
      duration_minutes = duration_minutes + 10,
      fee_coins = fee_coins + v_cost,
      reserved_coins = reserved_coins + v_cost
    WHERE id = b.id
    RETURNING * INTO b;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'EXTENSION_NEXT_BOOKED';
  END;

  UPDATE wallets SET balance = balance - v_cost, total_spent = total_spent + v_cost, updated_at = now()
    WHERE user_id = v_user AND balance >= v_cost;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;
  INSERT INTO transactions (user_id, amount, type, description)
    VALUES (v_user, -v_cost, 'spend', 'আগাম বুকিং: ১০ মিনিট বাড়ানো');
  INSERT INTO booking_ledger (booking_id, user_id, kind, coins) VALUES (b.id, v_user, 'extension_reserve', v_cost);
  PERFORM _booking_audit(b.id, b.slot_id, v_user, 'guest', 'extended',
    jsonb_build_object('new_ends_at', v_new_end, 'cost', v_cost));
  RETURN b;
END;
$$;

/** Participant or admin: settle once the clock allows (lazy settlement). */
CREATE OR REPLACE FUNCTION public.settle_booking(p_booking_id uuid)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
  v_role text;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  v_role := _booking_participant_role(b, v_user);
  RETURN _booking_settle(b.id, COALESCE(b.end_reason, 'time_up'), v_user, v_role);
END;
$$;

/** Batch settlement for cron / admin: no-shows and finished sessions. */
CREATE OR REPLACE FUNCTION public.process_due_bookings(p_limit integer DEFAULT 200)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_id uuid;
  v_count integer := 0;
BEGIN
  IF NOT (_booking_is_system() OR is_admin()) THEN RAISE EXCEPTION 'ADMIN_ONLY'; END IF;
  FOR v_id IN
    SELECT id FROM bookings
    WHERE settled_at IS NULL
      AND status IN ('confirmed', 'waiting', 'running')
      AND (
        (listener_checked_in_at IS NULL AND now() >= starts_at + interval '5 minutes')
        OR now() >= ends_at
      )
    ORDER BY starts_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 200), 1000))
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      PERFORM _booking_settle(v_id, NULL, v_user, CASE WHEN v_user IS NULL THEN 'system' ELSE 'admin' END);
      v_count := v_count + 1;
    EXCEPTION WHEN raise_exception THEN
      -- Not settleable yet (e.g. raced); leave for the next run.
      NULL;
    END;
  END LOOP;
  RETURN v_count;
END;
$$;

/**
 * BOOKING-DECISION-002: recover outstanding no-show dues from ANY Listener
 * earning credited after the due arose (regular instant calls included),
 * without changing finish_call. Each earning transaction is processed once;
 * recovery never exceeds the earning, the due or the current balance.
 */
CREATE OR REPLACE FUNCTION public.recover_booking_dues(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_due integer;
  v_balance integer;
  v_take integer;
  v_total integer := 0;
  v_now timestamptz := now();
BEGIN
  IF NOT (_booking_is_system() OR is_admin()) THEN RAISE EXCEPTION 'ADMIN_ONLY'; END IF;
  FOR r IN
    SELECT t.id, t.user_id, t.amount
    FROM transactions t
    JOIN booking_dues d ON d.listener_id = t.user_id
    WHERE t.type = 'earning' AND t.amount > 0
      AND d.due_coins > 0 AND d.due_since IS NOT NULL AND t.created_at >= d.due_since
      AND NOT EXISTS (SELECT 1 FROM booking_due_recoveries x WHERE x.transaction_id = t.id)
    ORDER BY t.created_at, t.id
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 500), 5000))
    FOR UPDATE OF t SKIP LOCKED
  LOOP
    SELECT due_coins INTO v_due FROM booking_dues WHERE listener_id = r.user_id FOR UPDATE;
    SELECT balance INTO v_balance FROM wallets WHERE user_id = r.user_id FOR UPDATE;
    v_take := GREATEST(0, LEAST(COALESCE(v_due, 0), r.amount, COALESCE(v_balance, 0)));
    INSERT INTO booking_due_recoveries (listener_id, transaction_id, source, earning_coins, recovered_coins)
      VALUES (r.user_id, r.id, 'instant_call', r.amount, v_take)
      ON CONFLICT (transaction_id) DO NOTHING;
    IF NOT FOUND OR v_take = 0 THEN CONTINUE; END IF;
    UPDATE wallets SET balance = balance - v_take, updated_at = v_now WHERE user_id = r.user_id;
    INSERT INTO transactions (user_id, amount, type, description)
      VALUES (r.user_id, -v_take, 'spend', 'আগাম বুকিং বকেয়া জরিমানা আদায়');
    UPDATE booking_dues SET due_coins = due_coins - v_take,
                            total_recovered_coins = total_recovered_coins + v_take,
                            due_since = CASE WHEN due_coins - v_take > 0 THEN due_since END,
                            updated_at = v_now
      WHERE listener_id = r.user_id;
    PERFORM _booking_audit(NULL, NULL, NULL, 'system', 'due_recovered',
      jsonb_build_object('listener_id', r.user_id, 'transaction_id', r.id,
                         'earning', r.amount, 'recovered', v_take));
    v_total := v_total + v_take;
  END LOOP;
  RETURN v_total;
END;
$$;

-- ---------------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_booking_settings(
  p_feature_enabled boolean,
  p_audio_rate_coins integer,
  p_video_rate_coins integer,
  p_listener_share_percent integer
)
RETURNS public.booking_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_old booking_settings%rowtype;
  v_new booking_settings%rowtype;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'ADMIN_ONLY'; END IF;
  SELECT * INTO v_old FROM booking_settings WHERE id FOR UPDATE;
  UPDATE booking_settings SET
    feature_enabled = COALESCE(p_feature_enabled, feature_enabled),
    audio_rate_coins = COALESCE(p_audio_rate_coins, audio_rate_coins),
    video_rate_coins = COALESCE(p_video_rate_coins, video_rate_coins),
    listener_share_percent = COALESCE(p_listener_share_percent, listener_share_percent),
    updated_by = v_user,
    updated_at = now()
  WHERE id
  RETURNING * INTO v_new;
  PERFORM _booking_audit(NULL, NULL, v_user, 'admin', 'settings_updated',
    jsonb_build_object('from', to_jsonb(v_old), 'to', to_jsonb(v_new)));
  RETURN v_new;
END;
$$;

/**
 * BOOKING-DECISION-001: the Guest cannot cancel a confirmed booking. Admin may
 * cancel before the session starts after a verified review (note required):
 * full Guest refund, no penalty.
 */
CREATE OR REPLACE FUNCTION public.admin_cancel_booking(p_booking_id uuid, p_note text DEFAULT NULL)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'ADMIN_ONLY'; END IF;
  -- BOOKING-DECISION-001: only after a verified review, recorded as a note.
  IF p_note IS NULL OR length(btrim(p_note)) < 5 THEN RAISE EXCEPTION 'REVIEW_NOTE_REQUIRED'; END IF;
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF b.settled_at IS NOT NULL OR b.status NOT IN ('pending', 'confirmed', 'waiting') OR b.session_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'BOOKING_NOT_CANCELLABLE';
  END IF;
  IF b.reserved_coins > 0 THEN
    UPDATE wallets SET balance = balance + b.reserved_coins,
                       total_spent = GREATEST(0, total_spent - b.reserved_coins),
                       updated_at = now()
      WHERE user_id = b.guest_id;
    INSERT INTO transactions (user_id, amount, type, description)
      VALUES (b.guest_id, b.reserved_coins, 'refund', 'আগাম বুকিং বাতিল (অ্যাডমিন)');
    INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
      VALUES (b.id, b.guest_id, 'refund', b.reserved_coins);
  END IF;
  UPDATE bookings SET status = 'cancelled', end_reason = 'admin_cancelled',
                      refund_coins = reserved_coins, refunded_minutes = duration_minutes,
                      settled_at = now()
    WHERE id = b.id RETURNING * INTO b;
  PERFORM _booking_audit(b.id, b.slot_id, v_user, 'admin', 'admin_cancelled',
    jsonb_build_object('refund', b.refund_coins, 'note', p_note));
  RETURN b;
END;
$$;

/**
 * Rule 15 after settlement: admin verifies a technical failure → the Guest
 * gets the unused session time back (from platform revenue). Applied once.
 */
CREATE OR REPLACE FUNCTION public.admin_apply_booking_technical_refund(p_booking_id uuid, p_note text DEFAULT NULL)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  b bookings%rowtype;
  v_target integer;
  v_extra integer;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'ADMIN_ONLY'; END IF;
  SELECT * INTO b FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF b.settled_at IS NULL THEN
    RETURN _booking_settle(b.id, 'technical_failure_verified', v_user, 'admin');
  END IF;
  IF b.status NOT IN ('completed', 'no_show') OR b.no_show_party = 'listener'
     OR b.end_reason = 'technical_failure_verified' THEN
    RAISE EXCEPTION 'TECHNICAL_REFUND_NOT_ALLOWED';
  END IF;
  v_target := (b.duration_minutes - b.paid_minutes) * b.guest_rate_coins;
  v_extra := LEAST(v_target - b.refund_coins, b.platform_revenue_coins);
  IF v_extra <= 0 THEN RAISE EXCEPTION 'NOTHING_TO_REFUND'; END IF;

  UPDATE wallets SET balance = balance + v_extra,
                     total_spent = GREATEST(0, total_spent - v_extra),
                     updated_at = now()
    WHERE user_id = b.guest_id;
  INSERT INTO transactions (user_id, amount, type, description)
    VALUES (b.guest_id, v_extra, 'refund', 'আগাম বুকিং: কারিগরি ত্রুটির রিফান্ড');
  INSERT INTO booking_ledger (booking_id, user_id, kind, coins)
    VALUES (b.id, b.guest_id, 'technical_refund', v_extra);
  UPDATE bookings SET
    status = 'refunded',
    no_show_party = NULL,
    end_reason = 'technical_failure_verified',
    refund_coins = refund_coins + v_extra,
    refunded_minutes = duration_minutes - paid_minutes,
    platform_revenue_coins = platform_revenue_coins - v_extra
  WHERE id = b.id RETURNING * INTO b;
  PERFORM _booking_audit(b.id, b.slot_id, v_user, 'admin', 'technical_refund',
    jsonb_build_object('refund', v_extra, 'note', p_note));
  RETURN b;
END;
$$;

/** Admin report: counts and coin totals per status in a time window. */
CREATE OR REPLACE FUNCTION public.admin_booking_report(
  p_from timestamptz DEFAULT now() - interval '30 days',
  p_to timestamptz DEFAULT now() + interval '30 days'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'ADMIN_ONLY'; END IF;
  SELECT jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'by_status', COALESCE((
      SELECT jsonb_object_agg(status, cnt) FROM (
        SELECT status, count(*) AS cnt FROM bookings
        WHERE starts_at >= p_from AND starts_at < p_to GROUP BY status
      ) t
    ), '{}'::jsonb),
    'totals', (
      SELECT jsonb_build_object(
        'bookings', count(*),
        'guest_fee', COALESCE(sum(fee_coins), 0),
        'refund', COALESCE(sum(refund_coins), 0),
        'listener_earning', COALESCE(sum(listener_earning_coins), 0),
        'platform_revenue', COALESCE(sum(platform_revenue_coins), 0),
        'penalty', COALESCE(sum(penalty_coins), 0),
        'penalty_due_created', COALESCE(sum(penalty_due_coins), 0),
        'connected_seconds', COALESCE(sum(connected_seconds), 0)
      ) FROM bookings WHERE starts_at >= p_from AND starts_at < p_to
    ),
    'outstanding_due', (SELECT COALESCE(sum(due_coins), 0) FROM booking_dues),
    'due_recovered_from_instant_calls', (
      SELECT COALESCE(sum(recovered_coins), 0) FROM booking_due_recoveries
      WHERE source = 'instant_call' AND created_at >= p_from AND created_at < p_to
    ),
    -- BOOKING-DECISION-007: Listener early endings, flagged when repeated.
    'listener_early_end', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('listener_id', listener_id, 'count', cnt, 'repeated', cnt >= 2)
                       ORDER BY cnt DESC)
      FROM (
        SELECT listener_id, count(*) AS cnt FROM bookings
        WHERE end_reason = 'listener_left_early' AND starts_at >= p_from AND starts_at < p_to
        GROUP BY listener_id
      ) e
    ), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- Public read helper: booked ranges of a Listener (no Guest identity leaked)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_listener_booked_ranges(
  p_listener_id uuid,
  p_from timestamptz DEFAULT now(),
  p_to timestamptz DEFAULT now() + interval '14 days'
)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz, buffer_ends_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.starts_at, b.ends_at, b.buffer_ends_at
  FROM bookings b
  WHERE auth.uid() IS NOT NULL
    AND b.listener_id = p_listener_id
    AND b.status IN ('pending', 'confirmed', 'waiting', 'running')
    AND b.ends_at > p_from AND b.starts_at < p_to
  ORDER BY b.starts_at;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._booking_audit(uuid, uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._booking_participant_role(public.bookings, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._booking_is_system() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._booking_settle(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._bookings_set_buffer() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.create_booking_slot(timestamptz, timestamptz, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_booking_slot(uuid, timestamptz, timestamptz, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_booking_slot_enabled(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_booking(uuid, timestamptz, integer, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.booking_listener_check_in(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.booking_guest_join(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.booking_mark_connected(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.booking_end_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.booking_extend(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.settle_booking(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_due_bookings(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.recover_booking_dues(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_booking_settings(boolean, integer, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_cancel_booking(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_apply_booking_technical_refund(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_booking_report(timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_listener_booked_ranges(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_booking_slot(timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_booking_slot(uuid, timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_booking_slot_enabled(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_booking(uuid, timestamptz, integer, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.booking_listener_check_in(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.booking_guest_join(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.booking_mark_connected(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.booking_end_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.booking_extend(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_due_bookings(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.recover_booking_dues(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_booking_settings(boolean, integer, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_booking(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_apply_booking_technical_refund(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_booking_report(timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_listener_booked_ranges(uuid, timestamptz, timestamptz) TO authenticated;
