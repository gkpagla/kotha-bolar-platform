#!/usr/bin/env bash
# Booking Slots v1 — local database tests.
# Creates a THROWAWAY local database, applies every migration in order on a
# Supabase stub, checks existing objects are untouched, runs rule tests and
# concurrency tests. Never point this at a real Supabase project.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
DB="${BOOKING_TEST_DB:-opurnota_booking_test}"
export PGOPTIONS="-c client_min_messages=warning"
PSQL=(psql -X -v ON_ERROR_STOP=1 -q)
if [ -n "${PGHOST:-}${PGPORT:-}${PGUSER:-}" ]; then :; fi
run_psql() { if [ "$(id -u)" = "0" ]; then su postgres -c "PGOPTIONS='$PGOPTIONS' $(printf '%q ' "${PSQL[@]}" "$@")"; else "${PSQL[@]}" "$@"; fi; }

echo "== reset database $DB (local)"
run_psql -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
run_psql -d "$DB" -f "$HERE/00_supabase_stub.sql"

echo "== apply existing migrations"
BOOKING_MIGRATIONS=()
for f in "$ROOT"/supabase/migrations/*.sql; do
  case "$f" in *booking*) BOOKING_MIGRATIONS+=("$f"); continue;; esac
  run_psql -d "$DB" -f "$f" >/dev/null
done
BEFORE="$(run_psql -d "$DB" -tA -f "$HERE/snapshot.sql")"

echo "== apply booking migrations"
for f in "${BOOKING_MIGRATIONS[@]}"; do echo "   $(basename "$f")"; run_psql -d "$DB" -f "$f" >/dev/null; done
# Idempotency: re-applying must not fail.
for f in "${BOOKING_MIGRATIONS[@]}"; do run_psql -d "$DB" -f "$f" >/dev/null; done
AFTER="$(run_psql -d "$DB" -tA -f "$HERE/snapshot.sql")"
if [ "$BEFORE" != "$AFTER" ]; then
  echo "not ok - existing functions/tables/policies changed by booking migrations"; exit 1
fi
echo "ok - existing wallet/call/settlement objects unchanged ($BEFORE)"

echo "== rule tests"
run_psql -d "$DB" -f "$HERE/10_booking_rules.test.sql" 2>&1 | grep -E "ok - |not ok|ERROR|assertions|^ +[0-9]+$" || true
FAILED="$(run_psql -d "$DB" -tA -c "SELECT count(*) FROM t.results WHERE NOT passed")"
PASSED="$(run_psql -d "$DB" -tA -c "SELECT count(*) FROM t.results WHERE passed")"
LAST="$(run_psql -d "$DB" -tA -c "SELECT name FROM t.results ORDER BY n DESC LIMIT 1")"
if [ "$FAILED" != "0" ] || [ "$LAST" != "all assertions passed" ]; then
  echo "not ok - rule tests failed (passed=$PASSED failed=$FAILED last=$LAST)"; exit 1
fi
echo "rule tests: $PASSED passed, 0 failed"

echo "== concurrency tests"
bash "$HERE/concurrency.sh" "$DB"
