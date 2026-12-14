CREATE OR REPLACE FUNCTION public._booking_settle(p_booking_id uuid, p_reason text, p_actor_id uuid, p_actor_role text)
 RETURNS bookings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b bookings%rowtype;
  v_now timestamptz := now();
  v_reason text;
  v_penalty integer := 0;
  v_balance integer;
  v_deducted integer := 0;
  v_due integer := 0;
  v_delay integer := 0;
  v_duration_s integer;
  v_serviceable integer;
  v_end timestamptz;
  v_seconds integer := 0;
  v_guest_late integer := 0;
  v_guest_caused boolean := false;
  v_billed_min integer := 0;
  v_charge integer := 0;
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

    v_penalty := (b.fee_paisa * 10 + 50) / 100;           -- 10%, rounded half up
    v_balance := _booking_wallet_lock(b.listener_id);
    v_deducted := LEAST(v_balance, v_penalty);
    v_due := v_penalty - v_deducted;
    v_refund := b.reserved_paisa;                           -- full refund to Guest

    IF v_refund > 0 THEN
      PERFORM _booking_wallet_credit(b.guest_id, v_refund, 'refund', 'আগাম বুকিং রিফান্ড: Listener উপস্থিত হননি');
      INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
        VALUES (b.id, b.guest_id, 'refund', v_refund);
    END IF;

    IF v_deducted > 0 THEN
      PERFORM _booking_wallet_debit(b.listener_id, v_deducted, 'আগাম বুকিং নো-শো জরিমানা', false);
      INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
        VALUES (b.id, b.listener_id, 'penalty_deducted', v_deducted);
      INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
        VALUES (b.id, NULL, 'platform_penalty', v_deducted);
    END IF;

    INSERT INTO booking_dues (listener_id, due_paisa, total_penalty_paisa)
      VALUES (b.listener_id, v_due, v_penalty)
      ON CONFLICT (listener_id) DO UPDATE
        SET due_paisa = booking_dues.due_paisa + EXCLUDED.due_paisa,
            total_penalty_paisa = booking_dues.total_penalty_paisa + EXCLUDED.total_penalty_paisa,
            due_since = CASE
              WHEN booking_dues.due_paisa > 0 THEN booking_dues.due_since
              WHEN EXCLUDED.due_paisa > 0 THEN v_now
              ELSE NULL END,
            updated_at = v_now;
    -- Fresh row: start recovering from earnings credited after now.
    UPDATE booking_dues SET due_since = v_now
      WHERE listener_id = b.listener_id AND due_paisa > 0 AND due_since IS NULL;
    IF v_due > 0 THEN
      INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
        VALUES (b.id, b.listener_id, 'penalty_due', v_due);
    END IF;

    UPDATE bookings SET
      status = 'no_show',
      no_show_party = 'listener',
      end_reason = COALESCE(end_reason, v_reason),
      connected_seconds = 0,
      billed_minutes = 0,
      paid_seconds = 0,
      refunded_minutes = duration_minutes,
      refund_paisa = v_refund,
      listener_earning_paisa = 0,
      platform_revenue_paisa = 0,
      penalty_paisa = v_penalty,
      penalty_deducted_paisa = v_deducted,
      penalty_due_paisa = v_due,
      settled_at = v_now
    WHERE id = b.id
    RETURNING * INTO b;

    PERFORM _booking_audit(b.id, b.slot_id, p_actor_id, p_actor_role, 'listener_no_show',
      jsonb_build_object('refund', v_refund, 'penalty', v_penalty,
                         'penalty_deducted', v_deducted, 'penalty_due', v_due));
    RETURN b;
  END IF;

  -- Listener checked in. Late seconds are unused time (rule 6, decision 009).
  v_duration_s := b.duration_minutes * 60;
  v_delay := LEAST(v_duration_s,
    FLOOR(GREATEST(0, EXTRACT(EPOCH FROM (b.listener_checked_in_at - b.starts_at))))::integer);
  v_serviceable := v_duration_s - v_delay;

  IF b.session_started_at IS NULL THEN
    IF v_now < b.ends_at AND v_reason NOT IN ('technical_failure_verified', 'guest_left_early', 'listener_left_early') THEN
      RAISE EXCEPTION 'NOT_YET_SETTLEABLE';
    END IF;
    IF b.guest_joined_at IS NULL AND v_reason = 'time_up' THEN
      v_party := 'guest';                                   -- Rule 14: no Listener penalty
    END IF;
    v_seconds := 0;
  ELSE
    -- Rules 3–5: end is fixed; setup time inside the window is not connected time.
    v_end := LEAST(COALESCE(b.session_ended_at, b.ends_at), b.ends_at, v_now);
    IF v_now < b.ends_at AND b.session_ended_at IS NULL
       AND v_reason NOT IN ('technical_failure_verified') THEN
      RAISE EXCEPTION 'NOT_YET_SETTLEABLE';
    END IF;
    v_seconds := LEAST(v_serviceable, GREATEST(0,
      FLOOR(EXTRACT(EPOCH FROM LEAST(v_end - GREATEST(b.session_started_at,b.starts_at),
        b.paired_time + CASE WHEN v_end-b.paired_at BETWEEN interval '0 seconds' AND interval '6 seconds'
          THEN v_end-b.paired_at ELSE interval '0 seconds' END)))::integer));
  END IF;

  -- BOOKING-DECISION-010: Guest late join or early leave → full booked fee
  -- (Listener's own late time stays refundable: BOOKING-DECISION-012).
  IF b.guest_joined_at IS NOT NULL THEN
    v_guest_late := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (
      b.guest_joined_at - GREATEST(b.starts_at, b.listener_checked_in_at))))::integer);
  END IF;
  v_guest_caused := v_reason = 'guest_left_early' OR v_guest_late > 0;   -- Rules 8–9

  IF v_party = 'guest' THEN
    v_billed_min := b.duration_minutes;                     -- BOOKING-DECISION-003: no refund
  ELSE
    -- BOOKING-DECISION-009: otherwise billed per started minute of connected time.
    v_billed_min := LEAST(b.duration_minutes, CEIL(
      (CASE WHEN v_guest_caused THEN v_serviceable ELSE v_seconds END) / 60.0)::integer);
  END IF;
  v_charge := v_billed_min * b.guest_rate_paisa;
  v_refund_min := b.duration_minutes - v_billed_min;
  v_refund := LEAST(b.reserved_paisa, b.fee_paisa - v_charge);
  -- BOOKING-DECISION-005/009: Listener paid per connected second, final paisa half-up.
  v_earning := LEAST(v_charge, ROUND(b.listener_rate_paisa * v_seconds / 60.0)::integer);
  v_platform := b.reserved_paisa - v_refund - v_earning;
  IF v_platform < 0 OR v_refund < 0 THEN RAISE EXCEPTION 'SETTLEMENT_INVARIANT'; END IF;

  IF v_refund > 0 THEN
    PERFORM _booking_wallet_credit(b.guest_id, v_refund, 'refund',
      'আগাম বুকিং আংশিক রিফান্ড: ' || v_refund_min || ' মিনিট');
    INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
      VALUES (b.id, b.guest_id, 'refund', v_refund);
  END IF;

  IF v_earning > 0 THEN
    -- Rule 13: outstanding due is recovered from future booking earnings first.
    SELECT due_paisa INTO v_existing_due FROM booking_dues WHERE listener_id = b.listener_id FOR UPDATE;
    v_recovered := LEAST(COALESCE(v_existing_due, 0), v_earning);
    v_credit := v_earning - v_recovered;
    IF v_recovered > 0 THEN
      UPDATE booking_dues SET due_paisa = due_paisa - v_recovered,
                              total_recovered_paisa = total_recovered_paisa + v_recovered,
                              due_since = CASE WHEN due_paisa - v_recovered > 0 THEN due_since END,
                              updated_at = v_now
        WHERE listener_id = b.listener_id;
      INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
        VALUES (b.id, b.listener_id, 'due_recovery', v_recovered);
    END IF;
    INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
      VALUES (b.id, b.listener_id, 'listener_earning', v_earning);
    IF v_credit > 0 THEN
      v_txn := _booking_wallet_credit(b.listener_id, v_credit, 'earning',
        'আগাম বুকিং আয়: ' || v_seconds || ' সেকেন্ড');
      -- Already net of inline recovery: never scan this earning again.
      INSERT INTO booking_due_recoveries (listener_id, transaction_id, source, earning_paisa, recovered_paisa)
        VALUES (b.listener_id, v_txn, 'booking', v_credit, 0);
    END IF;
  END IF;

  IF v_platform > 0 THEN
    INSERT INTO booking_ledger (booking_id, user_id, kind, amount_paisa)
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
    billed_minutes = v_billed_min,
    paid_seconds = v_seconds,
    refunded_minutes = v_refund_min,
    refund_paisa = v_refund,
    listener_earning_paisa = v_earning,
    due_recovered_paisa = v_recovered,
    platform_revenue_paisa = v_platform,
    settled_at = v_now
  WHERE id = b.id
  RETURNING * INTO b;

  PERFORM _booking_audit(b.id, b.slot_id, p_actor_id, p_actor_role, 'settled',
    jsonb_build_object('status', v_status, 'reason', v_reason, 'late_seconds', v_delay,
                       'billed_minutes', v_billed_min, 'paid_seconds', v_seconds, 'refund', v_refund, 'listener_earning', v_earning,
                       'due_recovered', v_recovered, 'platform', v_platform));
  RETURN b;
END;
$function$;

CREATE OR REPLACE FUNCTION public.booking_end_session(p_booking_id uuid)
 RETURNS bookings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  RETURN _booking_settle(b.id, v_reason, v_user, v_role);
END;
$function$;
