-- Booking Slots v1 — database rule tests (LOCAL test database only).
\set ON_ERROR_STOP on
SET client_min_messages = notice;

-- ---------------------------------------------------------------------------
-- Test helpers
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS t;
GRANT USAGE ON SCHEMA t TO authenticated;
CREATE TABLE IF NOT EXISTS t.results (n serial, name text, passed boolean);
GRANT INSERT, SELECT ON t.results TO authenticated;
GRANT USAGE ON SEQUENCE t.results_n_seq TO authenticated;

CREATE OR REPLACE FUNCTION t.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.results (name, passed) VALUES (p_name, COALESCE(p_cond, false));
  IF COALESCE(p_cond, false) THEN
    RAISE NOTICE 'ok - %', p_name;
  ELSE
    RAISE EXCEPTION 'not ok - %', p_name;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION t.eq(p_got anyelement, p_want anyelement, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO t.results (name, passed) VALUES (p_name, false);
    RAISE EXCEPTION 'not ok - % (got %, want %)', p_name, p_got, p_want;
  END IF;
  PERFORM t.ok(true, p_name);
END $$;

/** Runs SQL and asserts it fails with the given message code. */
CREATE OR REPLACE FUNCTION t.throws(p_sql text, p_code text, p_name text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_msg text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg LIKE '%' || p_code || '%' THEN
      PERFORM t.ok(true, p_name);
      RETURN;
    END IF;
    INSERT INTO t.results (name, passed) VALUES (p_name, false);
    RAISE EXCEPTION 'not ok - % (error "%" does not contain %)', p_name, v_msg, p_code;
  END;
  INSERT INTO t.results (name, passed) VALUES (p_name, false);
  RAISE EXCEPTION 'not ok - % (no error, expected %)', p_name, p_code;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO authenticated;

/** Act as a user (JWT sub) — call, then SET ROLE authenticated in the session. */
CREATE OR REPLACE FUNCTION t.login(p_user uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), false);
$$;

CREATE OR REPLACE FUNCTION t.make_user(p_id uuid, p_role text, p_balance integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (p_id, p_id || '@kothabolar.app', jsonb_build_object('role', CASE WHEN p_role = 'admin' THEN 'a' ELSE p_role END, 'nickname', 'u-' || left(p_id::text, 4)));
  IF p_role = 'admin' THEN UPDATE public.profiles SET role = 'admin' WHERE id = p_id; END IF;
  UPDATE public.wallets SET balance = p_balance WHERE user_id = p_id;
END $$;

/** Moves a booking (and its session facts) back in time by p_minutes. Test-only time travel. */
CREATE OR REPLACE FUNCTION t.shift(p_booking uuid, p_minutes integer) RETURNS void LANGUAGE sql AS $$
  UPDATE public.bookings SET
    starts_at = starts_at - make_interval(mins => p_minutes),
    ends_at = ends_at - make_interval(mins => p_minutes),
    listener_checked_in_at = listener_checked_in_at - make_interval(mins => p_minutes),
    guest_joined_at = guest_joined_at - make_interval(mins => p_minutes),
    session_started_at = session_started_at - make_interval(mins => p_minutes),
    session_ended_at = session_ended_at - make_interval(mins => p_minutes)
  WHERE id = p_booking;
$$;

CREATE OR REPLACE FUNCTION t.bal(p_user uuid) RETURNS integer LANGUAGE sql AS $$
  SELECT balance FROM public.wallets WHERE user_id = p_user;
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO authenticated;

-- Base minute for all scenarios.
CREATE TABLE t.clock AS SELECT date_trunc('minute', now()) + interval '1 hour' AS h;
GRANT SELECT ON t.clock TO authenticated;
CREATE OR REPLACE FUNCTION t.h(p_min integer) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT h + make_interval(mins => p_min) FROM t.clock;
$$;
GRANT EXECUTE ON FUNCTION t.h(integer) TO authenticated;

-- Users
SELECT t.make_user('adadadad-0000-0000-0000-000000000001', 'admin', 0);
SELECT t.make_user('aaaaaaaa-0000-0000-0000-000000000001', 'b', 0);   -- L1
SELECT t.make_user('aaaaaaaa-0000-0000-0000-000000000002', 'b', 0);   -- L2
SELECT t.make_user('11111111-0000-0000-0000-000000000001', 'a', 1000); -- G1
SELECT t.make_user('11111111-0000-0000-0000-000000000002', 'a', 1000); -- G2
SELECT t.make_user('11111111-0000-0000-0000-000000000003', 'a', 50);   -- G3 (poor)

\set ADMIN '''adadadad-0000-0000-0000-000000000001'''
\set L1 '''aaaaaaaa-0000-0000-0000-000000000001'''
\set L2 '''aaaaaaaa-0000-0000-0000-000000000002'''
\set G1 '''11111111-0000-0000-0000-000000000001'''
\set G2 '''11111111-0000-0000-0000-000000000002'''
\set G3 '''11111111-0000-0000-0000-000000000003'''

-- ---------------------------------------------------------------------------
-- 1. Feature flag + admin settings
-- ---------------------------------------------------------------------------
SELECT t.eq((SELECT feature_enabled FROM booking_settings), false, 'feature is OFF by default');
-- Decision 009/011: money is integer paisa; no default rate exists.
SELECT t.ok((SELECT audio_rate_paisa IS NULL AND video_rate_paisa IS NULL FROM booking_settings), 'no default booking rate (decision 011 interim)');

SELECT t.login(:L1);
SET ROLE authenticated;
SELECT t.throws($$SELECT create_booking_slot(t.h(0), t.h(60), 'audio')$$, 'BOOKING_DISABLED', 'slot creation blocked while feature OFF');
SELECT t.throws($$SELECT admin_update_booking_settings(true, NULL, NULL, NULL)$$, 'ADMIN_ONLY', 'non-admin cannot change settings');
RESET ROLE;

SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT t.throws($$SELECT admin_update_booking_settings(true, NULL, NULL, NULL)$$, 'RATE_NOT_CONFIGURED', 'feature cannot be enabled without taka rates');
-- Test rates: 10 paisa/min audio and video, 50% Listener share (5.00 paisa/min).
SELECT t.eq((SELECT feature_enabled FROM admin_update_booking_settings(true, 10, 10, 50)), true, 'admin sets paisa rates and turns feature ON');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 2. Slots: overlap, min length, roles
-- ---------------------------------------------------------------------------
SELECT t.login(:L1);
SET ROLE authenticated;
SELECT create_booking_slot(t.h(0), t.h(120), 'audio_video') AS slot_l1 \gset
SELECT t.throws($$SELECT create_booking_slot(t.h(60), t.h(180), 'audio')$$, 'SLOT_OVERLAP', 'overlapping slot rejected');
SELECT t.throws($$SELECT create_booking_slot(t.h(119), t.h(130), 'audio')$$, 'SLOT_OVERLAP', 'one-minute overlap rejected');
SELECT t.ok((SELECT create_booking_slot(t.h(120), t.h(180), 'audio')) IS NOT NULL, 'adjacent slot accepted (multiple slots)');
SELECT t.throws($$SELECT create_booking_slot(t.h(300), t.h(309), 'audio')$$, 'SLOT_TOO_SHORT', 'slot < 10 minutes rejected');
SELECT t.throws($$SELECT create_booking_slot(t.h(-120), t.h(-60), 'audio')$$, 'SLOT_IN_PAST', 'past slot rejected');
SELECT t.throws($$SELECT create_booking_slot(t.h(400), t.h(300), 'audio')$$, 'SLOT_INVALID_RANGE', 'inverted slot rejected');
SELECT t.throws($$INSERT INTO booking_slots (listener_id, starts_at, ends_at) VALUES (auth.uid(), t.h(500), t.h(600))$$, 'permission denied', 'direct slot insert blocked');
RESET ROLE;

SELECT t.login(:G1);
SET ROLE authenticated;
SELECT t.throws($$SELECT create_booking_slot(t.h(600), t.h(660), 'audio')$$, 'LISTENER_ONLY', 'guest cannot create slots');
RESET ROLE;

SELECT t.login(:L2);
SET ROLE authenticated;
SELECT create_booking_slot(t.h(0), t.h(120), 'audio') AS slot_l2 \gset
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 3. Booking: reservation, idempotency, gap, min duration, mode
-- ---------------------------------------------------------------------------
SELECT t.login(:G1);
SET ROLE authenticated;
SELECT create_booking(:'slot_l1', t.h(0), 10, 'audio', '00000000-0000-0000-0000-0000000000a1') AS b1 \gset
SELECT t.eq(t.bal(:G1), 900, 'full fee (10 min × 10 paisa) reserved from Guest wallet');
SELECT t.eq((SELECT create_booking(:'slot_l1', t.h(0), 10, 'audio', '00000000-0000-0000-0000-0000000000a1')), :'b1'::uuid, 'duplicate submit returns same booking');
SELECT t.eq(t.bal(:G1), 900, 'duplicate submit does not charge twice');
SELECT t.eq((SELECT count(*)::int FROM transactions WHERE user_id = auth.uid() AND type = 'spend'), 1, 'one spend transaction');
SELECT t.eq((SELECT guest_rate_paisa || '/' || listener_rate_paisa FROM bookings WHERE id = :'b1'), '10/5.00', 'rate locked: guest 10, listener 5.00 paisa/min');
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l1' || $$', t.h(20), 5, 'audio', gen_random_uuid())$$, 'BOOKING_TOO_SHORT', 'booking < 10 minutes rejected');
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l2' || $$', t.h(20), 10, 'video', gen_random_uuid())$$, 'MODE_UNAVAILABLE', 'video on audio-only slot rejected');
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l1' || $$', t.h(115), 10, 'audio', gen_random_uuid())$$, 'OUTSIDE_SLOT', 'booking beyond slot end rejected');
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l2' || $$', t.h(5), 10, 'audio', gen_random_uuid())$$, 'GUEST_ALREADY_BOOKED', 'guest cannot hold two overlapping bookings');
RESET ROLE;

SELECT t.login(:G2);
SET ROLE authenticated;
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l1' || $$', t.h(10), 10, 'audio', gen_random_uuid())$$, 'SLOT_TAKEN', 'no 1-minute gap → rejected (8:10 after 8:00–8:10)');
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l1' || $$', t.h(5), 10, 'audio', gen_random_uuid())$$, 'SLOT_TAKEN', 'overlapping booking rejected');
SELECT create_booking(:'slot_l1', t.h(11), 10, 'video', gen_random_uuid()) AS b2 \gset
SELECT t.ok(:'b2' IS NOT NULL, '8:11 start accepted after 8:00–8:10 (1-minute gap)');
SELECT t.eq(t.bal(:G2), 900, 'video uses regular video rate (10 paisa/min)');
-- RLS
SELECT t.eq((SELECT count(*)::int FROM bookings WHERE id = :'b1'), 0, 'RLS: guest cannot see another guest booking');
SELECT t.eq((SELECT count(*)::int FROM get_listener_booked_ranges(:L1)), 2, 'guest sees booked ranges without identities');
SELECT t.throws($$SELECT booking_guest_join('$$ || :'b1' || $$')$$, 'BOOKING_NOT_FOUND', 'guest cannot act on another guest booking');
SELECT t.throws($$UPDATE bookings SET status = 'cancelled' WHERE id = '$$ || :'b2' || $$'$$, 'permission denied', 'direct booking update blocked');
SELECT t.throws($$SELECT _booking_settle('$$ || :'b2' || $$', NULL, NULL, 'system')$$, 'permission denied', 'internal settle not callable by clients');
RESET ROLE;

SELECT t.login(:L1);
SET ROLE authenticated;
SELECT t.eq((SELECT count(*)::int FROM bookings), 2, 'RLS: listener sees own bookings');
SELECT t.throws($$SELECT update_booking_slot('$$ || :'slot_l1' || $$', t.h(15), t.h(120), 'audio_video')$$, 'SLOT_EXCLUDES_BOOKING', 'slot edit cannot drop a confirmed booking');
SELECT t.throws($$SELECT update_booking_slot('$$ || :'slot_l1' || $$', t.h(0), t.h(120), 'audio')$$, 'SLOT_HAS_VIDEO_BOOKING', 'slot cannot drop video while video booked');
SELECT set_booking_slot_enabled(:'slot_l1', false);
SELECT t.throws($$SELECT booking_listener_check_in('$$ || :'b1' || $$')$$, 'CHECKIN_TOO_EARLY', 'check-in only opens 5 minutes before start');
RESET ROLE;

SELECT t.login(:G3);
SET ROLE authenticated;
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l1' || $$', t.h(40), 10, 'audio', gen_random_uuid())$$, 'SLOT_DISABLED', 'disabled slot cannot be booked');
SELECT t.throws($$SELECT create_booking('$$ || :'slot_l2' || $$', t.h(40), 10, 'audio', gen_random_uuid())$$, 'INSUFFICIENT_BALANCE', 'insufficient balance rejected');
SELECT t.eq(t.bal(:G3), 50, 'failed booking leaves wallet untouched');
RESET ROLE;
SELECT t.eq((SELECT count(*)::int FROM bookings WHERE guest_id = :G3), 0, 'failed booking leaves no row');

SELECT t.login(:L1);
SET ROLE authenticated;
SELECT set_booking_slot_enabled(:'slot_l1', true);
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 4. Rate lock
-- ---------------------------------------------------------------------------
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT audio_rate_paisa FROM admin_update_booking_settings(NULL, 20, NULL, NULL);
RESET ROLE;
SELECT t.login(:G1);
SET ROLE authenticated;
SELECT create_booking(:'slot_l2', t.h(60), 10, 'audio', gen_random_uuid()) AS b3 \gset
SELECT t.eq((SELECT fee_paisa FROM bookings WHERE id = :'b3'), 200, 'new booking uses new admin rate');
SELECT t.eq((SELECT fee_paisa FROM bookings WHERE id = :'b1'), 100, 'confirmed booking keeps locked rate');
RESET ROLE;
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT audio_rate_paisa FROM admin_update_booking_settings(NULL, 10, NULL, NULL);
SELECT t.throws($$SELECT admin_cancel_booking('$$ || :'b3' || $$', NULL)$$, 'REVIEW_NOTE_REQUIRED', 'decision 001: admin cancel needs a review note');
SELECT t.throws($$SELECT admin_cancel_booking('$$ || :'b3' || $$', '   ')$$, 'REVIEW_NOTE_REQUIRED', 'decision 001: blank review note refused');
SELECT t.eq((admin_cancel_booking(:'b3', 'verified by phone review')).refund_paisa, 200, 'admin cancel refunds the full reserve');
RESET ROLE;
SELECT t.eq(t.bal(:G1), 900, 'guest wallet restored after admin cancel');

-- ---------------------------------------------------------------------------
-- 5. Settlement scenarios (time travel via t.shift, superuser only)
-- ---------------------------------------------------------------------------
-- Fresh actors per scenario.
SELECT t.make_user('aaaaaaaa-0000-0000-0000-0000000000f1', 'b', 0);
SELECT t.make_user('11111111-0000-0000-0000-0000000000f1', 'a', 2000);
\set LF '''aaaaaaaa-0000-0000-0000-0000000000f1'''
\set GF '''11111111-0000-0000-0000-0000000000f1'''
SELECT t.login(:LF);
SET ROLE authenticated;
SELECT create_booking_slot(t.h(200), t.h(500), 'audio_video') AS slot_f \gset
RESET ROLE;

-- 5a. Full session: Listener earns duration × listener rate.
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(200), 10, 'audio', gen_random_uuid()) AS s_full \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at,
  session_started_at = starts_at, status = 'running' WHERE id = :'s_full';
SELECT t.shift(:'s_full', 200 + 70);
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT (settle_booking(:'s_full')).status AS st \gset
SELECT t.eq(:'st'::text, 'completed'::text, 'full session completed');
SELECT t.eq((SELECT refund_paisa || '/' || listener_earning_paisa || '/' || platform_revenue_paisa FROM bookings WHERE id = :'s_full'), '0/50/50', 'full: refund 0, listener 50, platform 50');
SELECT t.eq((settle_booking(:'s_full')).refund_paisa, 0, 'second settle is a no-op');
RESET ROLE;
SELECT t.eq(t.bal(:LF), 50, 'listener credited once');

-- 5b. Listener joins 2 minutes late → Guest billed 8 started minutes, Listener paid 480 s.
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(215), 10, 'audio', gen_random_uuid()) AS s_late \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at + interval '2 minutes', guest_joined_at = starts_at,
  session_started_at = starts_at + interval '2 minutes', status = 'running' WHERE id = :'s_late';
SELECT t.shift(:'s_late', 215 + 70);
SELECT t.login(:LF);
SET ROLE authenticated;
SELECT (settle_booking(:'s_late')).id IS NOT NULL;
SELECT t.eq((SELECT refund_paisa || '/' || listener_earning_paisa || '/' || billed_minutes || '/' || paid_seconds FROM bookings WHERE id = :'s_late'), '20/40/8/480', 'late 2 min: refund 20, listener 40 for 480 s');
RESET ROLE;

-- 5c. Guest ends after 4 of 10 minutes → no refund, Listener paid 4, rest platform.
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(230), 10, 'audio', gen_random_uuid()) AS s_early \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at,
  session_started_at = starts_at, status = 'running' WHERE id = :'s_early';
SELECT t.shift(:'s_early', 230 + 60 + 4);  -- started 4 minutes ago, 6 minutes left
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT (booking_end_session(:'s_early')).end_reason AS er \gset
SELECT t.eq(:'er'::text, 'guest_left_early'::text, 'guest early exit recorded');
-- Real clock: about 4 minutes connected (exact seconds vary with the test's base minute).
SELECT t.ok((SELECT paid_seconds BETWEEN 240 AND 299 FROM bookings WHERE id = :'s_early'), 'guest exit after ~4 min: connected seconds recorded');
SELECT t.eq((SELECT refund_paisa || '/' || billed_minutes || '/' || (listener_earning_paisa = ROUND(paid_seconds * 5 / 60.0)::int)
                    || '/' || (platform_revenue_paisa = 100 - listener_earning_paisa) FROM bookings WHERE id = :'s_early'),
            '0/10/true/true', 'guest exit: no refund, listener paid per second, rest platform');
SELECT t.eq((SELECT ends_at - starts_at FROM bookings WHERE id = :'s_early'), interval '10 minutes', 'fixed end time unchanged');
RESET ROLE;

-- 5c2. BOOKING-DECISION-009: setup took 90 s → 510 s connected → Guest billed ceil = 9 minutes;
-- Listener 5.00 × 510 / 60 = 42.5 paisa → 43 (final paisa half-up).
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(275), 10, 'audio', gen_random_uuid()) AS s_setup \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at,
  session_started_at = starts_at + interval '90 seconds', status = 'running' WHERE id = :'s_setup';
SELECT t.shift(:'s_setup', 275 + 70);
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT (settle_booking(:'s_setup')).id IS NOT NULL;
RESET ROLE;
SELECT t.eq((SELECT billed_minutes || '/' || paid_seconds || '/' || refund_paisa || '/' || listener_earning_paisa || '/' || platform_revenue_paisa
             FROM bookings WHERE id = :'s_setup'), '9/510/10/43/47', 'decision 009: started-minute billing, per-second pay, half-up paisa');

-- 5c3. BOOKING-DECISION-010: Guest joins 3 minutes late (+60 s setup) → full booked fee.
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(290), 10, 'audio', gen_random_uuid()) AS s_glate \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at + interval '3 minutes',
  session_started_at = starts_at + interval '4 minutes', status = 'running' WHERE id = :'s_glate';
SELECT t.shift(:'s_glate', 290 + 70);
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT (settle_booking(:'s_glate')).id IS NOT NULL;
RESET ROLE;
SELECT t.eq((SELECT billed_minutes || '/' || paid_seconds || '/' || refund_paisa || '/' || listener_earning_paisa
             FROM bookings WHERE id = :'s_glate'), '10/360/0/30', 'decision 010: guest late join → full fee, listener paid 360 s');

-- 5c4. BOOKING-DECISION-012: Listener 2 min late, then Guest leaves at minute 5 →
-- Listener's 2 late minutes refunded, the rest charged; Listener paid 180 s.
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(305), 10, 'audio', gen_random_uuid()) AS s_mixed \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at + interval '2 minutes', guest_joined_at = starts_at,
  session_started_at = starts_at + interval '2 minutes', session_ended_at = starts_at + interval '5 minutes',
  end_reason = 'guest_left_early', status = 'running' WHERE id = :'s_mixed';
SELECT t.shift(:'s_mixed', 305 + 70);
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT (settle_booking(:'s_mixed')).id IS NOT NULL;
RESET ROLE;
SELECT t.eq((SELECT billed_minutes || '/' || refund_paisa || '/' || paid_seconds || '/' || listener_earning_paisa
             FROM bookings WHERE id = :'s_mixed'), '8/20/180/15', 'decision 012: listener late refunded, guest early exit charged');

-- 5d. Listener no-show → full refund + 10% penalty, partial deduction, due.
SELECT t.make_user('aaaaaaaa-0000-0000-0000-0000000000f2', 'b', 3);
\set LN '''aaaaaaaa-0000-0000-0000-0000000000f2'''
SELECT t.login(:LN);
SET ROLE authenticated;
SELECT create_booking_slot(t.h(200), t.h(500), 'audio') AS slot_n \gset
RESET ROLE;
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT t.bal(auth.uid()) AS gf_before \gset
SELECT create_booking(:'slot_n', t.h(300), 10, 'audio', gen_random_uuid()) AS s_ns \gset
RESET ROLE;
SELECT t.shift(:'s_ns', 300 + 60 + 6);       -- started 6 minutes ago, no check-in
SELECT t.login(:LN);
SET ROLE authenticated;
SELECT t.throws($$SELECT booking_listener_check_in('$$ || :'s_ns' || $$')$$, 'CHECKIN_WINDOW_CLOSED', 'check-in after 5 minutes refused');
SELECT t.throws($$SELECT process_due_bookings(10)$$, 'ADMIN_ONLY', 'batch settlement admin/system only');
RESET ROLE;
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT t.ok(process_due_bookings(50) >= 1, 'admin batch settles due bookings');
RESET ROLE;
SELECT t.eq((SELECT status || '/' || no_show_party FROM bookings WHERE id = :'s_ns'), 'no_show/listener', 'listener marked no-show');
SELECT t.eq((SELECT refund_paisa || '/' || penalty_paisa || '/' || penalty_deducted_paisa || '/' || penalty_due_paisa FROM bookings WHERE id = :'s_ns'), '100/10/3/7', 'full refund, 10% penalty, 3 deducted, 7 due');
SELECT t.eq(t.bal(:GF), :gf_before, 'guest fully refunded');
SELECT t.eq(t.bal(:LN), 0, 'listener balance deducted only to zero');
SELECT t.eq((SELECT due_paisa FROM booking_dues WHERE listener_id = :LN), 7, 'remaining penalty becomes due');

-- 5e. Future earnings recover the due.
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_n', t.h(320), 10, 'audio', gen_random_uuid()) AS s_rec \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at,
  session_started_at = starts_at, status = 'running' WHERE id = :'s_rec';
SELECT t.shift(:'s_rec', 320 + 70);
SELECT t.login(:LN);
SET ROLE authenticated;
SELECT (settle_booking(:'s_rec')).due_recovered_paisa AS rec \gset
SELECT t.eq(:rec, 7, 'due recovered from next earning');
SELECT t.eq((SELECT due_paisa FROM booking_dues), 0, 'due cleared');
RESET ROLE;
SELECT t.eq(t.bal(:LN), 43, 'listener receives earning minus recovered due (50 − 7)');
SELECT t.ok(EXISTS (SELECT 1 FROM booking_due_recoveries WHERE listener_id = :LN AND source = 'booking'),
  'booking earning marked as already processed for due recovery');

-- 5e2. BOOKING-DECISION-002: due recovered from later instant-call earnings (finish_call untouched).
UPDATE wallets SET balance = 0 WHERE user_id = :LN;
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_n', t.h(340), 10, 'audio', gen_random_uuid()) AS s_ns2 \gset
RESET ROLE;
SELECT t.shift(:'s_ns2', 340 + 60 + 6);
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT t.ok(process_due_bookings(50) >= 1, 'second no-show settled');
RESET ROLE;
SELECT t.eq((SELECT due_paisa FROM booking_dues WHERE listener_id = :LN), 10, 'new due created (balance zero)');
SELECT t.ok((SELECT due_since FROM booking_dues WHERE listener_id = :LN) IS NOT NULL, 'due_since recorded');
-- An instant-call earning from before the due must be ignored.
INSERT INTO transactions (user_id, amount, type, description, created_at)
  VALUES (:LN, 30, 'earning', 'old instant call', now() - interval '1 day');
-- Two instant-call earnings after the due (as finish_call records them).
UPDATE wallets SET balance = balance + 6 WHERE user_id = :LN;
INSERT INTO transactions (user_id, amount, type, description) VALUES (:LN, 6, 'earning', 'instant call 1');
UPDATE wallets SET balance = balance + 20 WHERE user_id = :LN;
INSERT INTO transactions (user_id, amount, type, description) VALUES (:LN, 20, 'earning', 'instant call 2');
SELECT t.login(:LN);
SET ROLE authenticated;
SELECT t.throws($$SELECT recover_booking_dues(10)$$, 'ADMIN_ONLY', 'due recovery admin/system only');
SELECT t.ok(NOT EXISTS (SELECT 1 FROM booking_due_recoveries WHERE listener_id <> auth.uid()), 'due recoveries RLS: own rows only');
RESET ROLE;
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT t.eq(recover_booking_dues(100), 10, 'decision 002: 10 paisa recovered from instant-call earnings');
SELECT t.eq(recover_booking_dues(100), 0, 'recovery is idempotent');
RESET ROLE;
SELECT t.eq((SELECT due_paisa FROM booking_dues WHERE listener_id = :LN), 0, 'due cleared by instant-call earnings');
SELECT t.ok((SELECT due_since FROM booking_dues WHERE listener_id = :LN) IS NULL, 'due_since reset when cleared');
SELECT t.eq(t.bal(:LN), 16, 'wallet: 6 + 20 earned − 10 recovered');
SELECT t.eq((SELECT string_agg(recovered_paisa::text, ',' ORDER BY created_at, earning_paisa) FROM booking_due_recoveries
             WHERE listener_id = :LN AND source = 'instant_call'), '6,4', 'recovered 6 then 4; old earning ignored');
SELECT t.eq((SELECT count(*)::int FROM transactions WHERE user_id = :LN AND type = 'spend' AND amount < 0
             AND description = 'আগাম বুকিং বকেয়া জরিমানা আদায়'), 2, 'each recovery recorded as a wallet transaction');

-- 5f. Guest absent, Listener ready → no Listener penalty.
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(245), 10, 'audio', gen_random_uuid()) AS s_gns \gset
RESET ROLE;
-- Listener checked in 2 minutes late: decision 003 still gives the absent Guest no refund.
UPDATE bookings SET listener_checked_in_at = starts_at + interval '2 minutes', status = 'waiting' WHERE id = :'s_gns';
SELECT t.shift(:'s_gns', 245 + 70);
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT process_due_bookings(50) >= 1;
RESET ROLE;
SELECT t.eq((SELECT status || '/' || no_show_party || '/' || penalty_paisa || '/' || refund_paisa FROM bookings WHERE id = :'s_gns'), 'no_show/guest/0/0', 'guest no-show: no penalty, no refund');

-- 5g. Session recorded as a Guest early exit at 6 min (billed in full); Admin later verifies a
-- technical failure → refund the unused 4 minutes once (decision 009 started-minute billing).
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(260), 10, 'audio', gen_random_uuid()) AS s_tech \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at,
  session_started_at = starts_at, session_ended_at = starts_at + interval '6 minutes',
  end_reason = 'guest_left_early', status = 'running' WHERE id = :'s_tech';
SELECT t.shift(:'s_tech', 260 + 70);
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT (settle_booking(:'s_tech')).id IS NOT NULL;
SELECT t.throws($$SELECT admin_apply_booking_technical_refund('$$ || :'s_tech' || $$')$$, 'ADMIN_ONLY', 'guest cannot self-approve technical refund');
RESET ROLE;
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT (admin_apply_booking_technical_refund(:'s_tech', 'verified')).refund_paisa AS tr \gset
SELECT t.eq(:tr, 40, 'technical failure refunds 4 unused minutes');
SELECT t.throws($$SELECT admin_apply_booking_technical_refund('$$ || :'s_tech' || $$')$$, 'TECHNICAL_REFUND_NOT_ALLOWED', 'technical refund applied once');
RESET ROLE;
SELECT t.eq((SELECT status || '/' || listener_earning_paisa || '/' || platform_revenue_paisa FROM bookings WHERE id = :'s_tech'), 'refunded/30/30', 'listener keeps 6-minute earning; refund comes from platform share');
SELECT t.throws($$UPDATE bookings SET refund_paisa = reserved_paisa WHERE id = '$$ || :'s_tech' || $$'$$, 'bookings_refund_protection', 'refund protection constraint');
SELECT t.eq((SELECT count(*)::int FROM booking_ledger WHERE booking_id = :'s_full' AND kind = 'listener_earning'), 1, 'single earning ledger row');

-- 5h. Extension only when the next 10 minutes are free.
-- Availability that covers "now" (inserted directly: test time travel).
INSERT INTO booking_slots (listener_id, starts_at, ends_at, mode_offer)
  VALUES (:LF, t.h(-90), t.h(0), 'audio'), (:LN, t.h(-90), t.h(0), 'audio');
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT create_booking(:'slot_f', t.h(400), 10, 'audio', gen_random_uuid()) AS s_ext \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at,
  session_started_at = starts_at, status = 'running' WHERE id = :'s_ext';
SELECT t.shift(:'s_ext', 400 + 60 + 5);     -- 5 minutes left
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT t.throws($$SELECT booking_extend('$$ || :'s_ext' || $$')$$, 'EXTENSION_NOT_OPEN', 'extension hidden until last 2 minutes');
RESET ROLE;
SELECT t.shift(:'s_ext', 4);                -- 1 minute left
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT t.bal(auth.uid()) AS before_ext \gset
SELECT (booking_extend(:'s_ext')).duration_minutes AS ext_d \gset
SELECT t.eq(:ext_d, 20, 'extension adds 10 minutes when free');
SELECT t.eq(t.bal(auth.uid()), :before_ext - 100, 'extension charged at locked rate');
SELECT t.eq((SELECT fee_paisa || '/' || reserved_paisa FROM bookings WHERE id = :'s_ext'), '200/200', 'extension adds to reserved fee');
RESET ROLE;

-- Next booking 1 minute after the end → extension disabled with a warning.
SELECT t.make_user('11111111-0000-0000-0000-0000000000f8', 'a', 1000);
SELECT t.make_user('11111111-0000-0000-0000-0000000000f9', 'a', 1000);
SELECT t.login('11111111-0000-0000-0000-0000000000f8');
SET ROLE authenticated;
SELECT create_booking(:'slot_n', t.h(430), 10, 'audio', gen_random_uuid()) AS s_ext2 \gset
RESET ROLE;
SELECT t.login('11111111-0000-0000-0000-0000000000f9');
SET ROLE authenticated;
SELECT create_booking(:'slot_n', t.h(441), 10, 'audio', gen_random_uuid()) AS s_next \gset
RESET ROLE;
UPDATE bookings SET listener_checked_in_at = starts_at, guest_joined_at = starts_at,
  session_started_at = starts_at, status = 'running' WHERE id = :'s_ext2';
-- s_ext2: now-9 .. now+1 ; s_next starts at now+2 (exactly after the gap).
SELECT t.shift(:'s_next', 499);
SELECT t.shift(:'s_ext2', 499);
SELECT t.login('11111111-0000-0000-0000-0000000000f8');
SET ROLE authenticated;
SELECT t.bal(auth.uid()) AS before_ext2 \gset
SELECT t.throws($$SELECT booking_extend('$$ || :'s_ext2' || $$')$$, 'EXTENSION_NEXT_BOOKED', 'extension disabled when next booking exists');
SELECT t.eq(t.bal(auth.uid()), :before_ext2, 'failed extension charges nothing');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 6. Admin report + audit
-- ---------------------------------------------------------------------------
SELECT t.login(:ADMIN);
SET ROLE authenticated;
SELECT t.ok((admin_booking_report(now() - interval '2 days', now() + interval '2 days') -> 'totals' ->> 'bookings')::int >= 8, 'admin report totals');
SELECT t.ok((SELECT count(*) FROM booking_audit_log) > 20, 'audit history recorded');
SELECT t.ok(jsonb_typeof(admin_booking_report(now() - interval '2 days', now() + interval '2 days') -> 'listener_early_end') = 'array', 'decision 007: early-end tracking in report');
SELECT t.ok((admin_booking_report(now() - interval '2 days', now() + interval '2 days') ->> 'due_recovered_from_instant_calls')::int >= 10, 'report shows instant-call due recovery');
RESET ROLE;
SELECT t.login(:GF);
SET ROLE authenticated;
SELECT t.throws($$SELECT admin_booking_report()$$, 'ADMIN_ONLY', 'report admin-only');
SELECT t.ok((SELECT bool_and(b.guest_id = auth.uid() OR b.listener_id = auth.uid()) FROM booking_audit_log a JOIN bookings b ON b.id = a.booking_id), 'audit RLS limited to own bookings');
RESET ROLE;

SELECT t.ok(NOT EXISTS (SELECT 1 FROM t.results WHERE NOT passed), 'all assertions passed');
SELECT count(*) AS assertions FROM t.results;
