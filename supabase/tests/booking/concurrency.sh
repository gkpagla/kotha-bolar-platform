#!/usr/bin/env bash
# Booking Slots v1 — concurrency tests (LOCAL test database only).
# Many parallel psql sessions are released at the same instant by an advisory
# lock barrier and race for the same resources.
set -euo pipefail
DB="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
chmod 777 "$TMP"
trap 'rm -rf "$TMP"' EXIT

q() { # q "<sql>" -> runs as postgres, tuples only
  if [ "$(id -u)" = "0" ]; then su postgres -c "psql -X -q -tA -v ON_ERROR_STOP=1 -d $DB -c $(printf '%q' "$1")"; else psql -X -q -tA -v ON_ERROR_STOP=1 -d "$DB" -c "$1"; fi
}
worker() { # worker <user-uuid> "<sql>" <outfile>
  local sql="SELECT pg_advisory_lock_shared(4242); SELECT pg_advisory_unlock_shared(4242);
SELECT set_config('request.jwt.claim.sub', '$1', false); SET ROLE authenticated; $2"
  if [ "$(id -u)" = "0" ]; then
    su postgres -c "psql -X -q -tA -d $DB -c $(printf '%q' "$sql")" >"$3" 2>&1 || true
  else
    psql -X -q -tA -d "$DB" -c "$sql" >"$3" 2>&1 || true
  fi
}
barrier_hold() { # holds the exclusive lock for N seconds in the background
  if [ "$(id -u)" = "0" ]; then
    su postgres -c "psql -X -q -d $DB -c \"SELECT pg_advisory_lock(4242); SELECT pg_sleep($1);\"" >/dev/null &
  else
    psql -X -q -d "$DB" -c "SELECT pg_advisory_lock(4242); SELECT pg_sleep($1);" >/dev/null &
  fi
  BARRIER_PID=$!
  sleep 0.5
}
pass=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then echo "ok - $1"; pass=$((pass + 1)); else echo "not ok - $1 (got $2, want $3)"; exit 1; fi
}
N=20

# Setup: one Listener + slot, N guests with 1000 paisa each.
# Explicit paisa rates (decision 009/011: no default rate): 10 paisa/min, 50% share.
q "UPDATE booking_settings SET feature_enabled = true, audio_rate_paisa = 10, video_rate_paisa = 10, listener_share_percent = 50;" >/dev/null
L="cccccccc-0000-0000-0000-000000000001"
q "SELECT t.make_user('$L', 'b', 0);" >/dev/null
q "INSERT INTO booking_slots (listener_id, starts_at, ends_at, mode_offer) VALUES ('$L', t.h(600), t.h(720), 'audio_video');" >/dev/null
SLOT="$(q "SELECT id FROM booking_slots WHERE listener_id = '$L';")"
for i in $(seq 1 $N); do
  q "SELECT t.make_user('dddddddd-0000-0000-0000-$(printf '%012d' "$i")', 'a', 1000);" >/dev/null
done
guest() { echo "dddddddd-0000-0000-0000-$(printf '%012d' "$1")"; }

# 1. N guests race for the same start time → exactly one wins.
barrier_hold 2
for i in $(seq 1 $N); do
  worker "$(guest "$i")" "SELECT create_booking('$SLOT', t.h(600), 10, 'audio', gen_random_uuid());" "$TMP/race_$i" &
done
wait
check "same slot/time, $N parallel guests → 1 booking" "$(q "SELECT count(*) FROM bookings WHERE slot_id = '$SLOT' AND starts_at = t.h(600);")" "1"
check "losers got SLOT_TAKEN" "$(grep -l SLOT_TAKEN "$TMP"/race_* | wc -l | tr -d ' ')" "$((N - 1))"
check "only the winner was charged" "$(q "SELECT sum(1000 - balance) FROM wallets WHERE user_id::text LIKE 'dddddddd%';")" "100"

# 2. N guests race for overlapping times (gap rule) → exactly one more booking.
barrier_hold 2
for i in $(seq 1 $N); do
  worker "$(guest "$i")" "SELECT create_booking('$SLOT', t.h(611 + ($i % 5)), 10, 'audio', gen_random_uuid());" "$TMP/gap_$i" &
done
wait
check "overlapping times, parallel → 1 more booking" "$(q "SELECT count(*) FROM bookings WHERE slot_id = '$SLOT';")" "2"
check "gap constraint holds" "$(q "SELECT count(*) FROM bookings a JOIN bookings b ON a.listener_id = b.listener_id AND a.id < b.id AND tstzrange(a.starts_at, a.buffer_ends_at) && tstzrange(b.starts_at, b.buffer_ends_at) WHERE a.status IN ('confirmed','waiting','running','pending') AND b.status IN ('confirmed','waiting','running','pending');")" "0"

# 3. Same guest double-submits the same request 10× in parallel → 1 booking, 1 charge.
G="$(guest 7)"
BEFORE="$(q "SELECT balance FROM wallets WHERE user_id = '$G';")"
barrier_hold 2
for i in $(seq 1 10); do
  worker "$G" "SELECT create_booking('$SLOT', t.h(660), 10, 'video', 'eeeeeeee-0000-0000-0000-000000000001');" "$TMP/dup_$i" &
done
wait
check "duplicate submits → 1 booking" "$(q "SELECT count(*) FROM bookings WHERE client_request_id = 'eeeeeeee-0000-0000-0000-000000000001';")" "1"
check "duplicate submits → charged once" "$(q "SELECT $BEFORE - balance FROM wallets WHERE user_id = '$G';")" "100"

# 4. One guest with balance for a single booking books 5 different listeners at once.
P="dddddddd-0000-0000-0000-000000000999"
q "SELECT t.make_user('$P', 'a', 100);" >/dev/null
for i in $(seq 1 5); do
  q "SELECT t.make_user('cccccccc-0000-0000-0000-00000000010$i', 'b', 0);
     INSERT INTO booking_slots (listener_id, starts_at, ends_at) VALUES ('cccccccc-0000-0000-0000-00000000010$i', t.h(800), t.h(900));" >/dev/null
done
barrier_hold 2
for i in $(seq 1 5); do
  S="$(q "SELECT id FROM booking_slots WHERE listener_id = 'cccccccc-0000-0000-0000-00000000010$i';")"
  worker "$P" "SELECT create_booking('$S', t.h(800 + $i * 15), 10, 'audio', gen_random_uuid());" "$TMP/poor_$i" &
done
wait
check "balance for one booking → only 1 of 5 parallel succeeds" "$(q "SELECT count(*) FROM bookings WHERE guest_id = '$P';")" "1"
check "wallet never negative" "$(q "SELECT balance FROM wallets WHERE user_id = '$P';")" "0"

# 5. Same guest, overlapping times on 5 listeners in parallel → 1 booking (guest overlap guard).
Q="dddddddd-0000-0000-0000-000000000998"
q "SELECT t.make_user('$Q', 'a', 5000);" >/dev/null
barrier_hold 2
for i in $(seq 1 5); do
  S="$(q "SELECT id FROM booking_slots WHERE listener_id = 'cccccccc-0000-0000-0000-00000000010$i';")"
  worker "$Q" "SELECT create_booking('$S', t.h(880), 10, 'audio', gen_random_uuid());" "$TMP/ovl_$i" &
done
wait
check "same guest overlapping parallel bookings → 1" "$(q "SELECT count(*) FROM bookings WHERE guest_id = '$Q';")" "1"
check "same guest charged once" "$(q "SELECT 5000 - balance FROM wallets WHERE user_id = '$Q';")" "100"

# 6. Parallel settlement (guest, listener, admin batch ×N) → refund/earning exactly once.
B="$(q "SELECT id FROM bookings WHERE slot_id = '$SLOT' AND starts_at = t.h(600);")"
BG="$(q "SELECT guest_id FROM bookings WHERE id = '$B';")"
q "UPDATE bookings SET listener_checked_in_at = starts_at + interval '2 minutes', guest_joined_at = starts_at,
     session_started_at = starts_at + interval '2 minutes', status = 'running' WHERE id = '$B';
   SELECT t.shift('$B', 700);" >/dev/null
GB="$(q "SELECT balance FROM wallets WHERE user_id = '$BG';")"
ADMIN="adadadad-0000-0000-0000-000000000001"
barrier_hold 2
for i in $(seq 1 8); do
  worker "$BG" "SELECT (settle_booking('$B')).status;" "$TMP/st_g_$i" &
  worker "$L" "SELECT (settle_booking('$B')).status;" "$TMP/st_l_$i" &
  worker "$ADMIN" "SELECT process_due_bookings(100);" "$TMP/st_a_$i" &
done
wait
check "parallel settle → one refund row" "$(q "SELECT count(*) FROM booking_ledger WHERE booking_id = '$B' AND kind = 'refund';")" "1"
check "parallel settle → one earning row" "$(q "SELECT count(*) FROM booking_ledger WHERE booking_id = '$B' AND kind = 'listener_earning';")" "1"
check "guest refunded exactly 2 late minutes" "$(q "SELECT balance - $GB FROM wallets WHERE user_id = '$BG';")" "20"
check "listener paid exactly 8 minutes" "$(q "SELECT balance FROM wallets WHERE user_id = '$L';")" "40"
check "no settlement errors" "$(cat "$TMP"/st_* | grep -c ERROR || true)" "0"

# 7. Global money invariant: per booking, refund + earning + platform = reserved.
check "money conserved on every settled booking" "$(q "SELECT count(*) FROM bookings WHERE settled_at IS NOT NULL AND status <> 'cancelled' AND status <> 'no_show' AND refund_paisa + listener_earning_paisa + platform_revenue_paisa <> reserved_paisa;")" "0"

# 8. BOOKING-DECISION-002: parallel due recovery never recovers twice.
R="cccccccc-0000-0000-0000-000000000777"
q "SELECT t.make_user('$R', 'b', 0);
   INSERT INTO booking_dues (listener_id, due_paisa, total_penalty_paisa, due_since)
     VALUES ('$R', 15, 15, now() - interval '1 minute');
   UPDATE wallets SET balance = 40 WHERE user_id = '$R';
   INSERT INTO transactions (user_id, amount, type, description)
     SELECT '$R', 10, 'earning', 'instant call ' || g FROM generate_series(1, 4) g;" >/dev/null
barrier_hold 2
for i in $(seq 1 8); do
  worker "$ADMIN" "SELECT recover_booking_dues(100);" "$TMP/rec_$i" &
done
wait
check "parallel recovery → due cleared exactly" "$(q "SELECT due_paisa || '/' || total_recovered_paisa FROM booking_dues WHERE listener_id = '$R';")" "0/15"
check "parallel recovery → wallet debited once" "$(q "SELECT balance FROM wallets WHERE user_id = '$R';")" "25"
check "parallel recovery → each earning processed once" "$(q "SELECT count(*) || '/' || sum(recovered_paisa) FROM booking_due_recoveries WHERE listener_id = '$R';")" "4/15"
check "no recovery errors" "$(cat "$TMP"/rec_* | grep -c ERROR || true)" "0"

echo "concurrency tests: $pass passed, 0 failed"
