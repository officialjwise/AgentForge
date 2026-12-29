#!/usr/bin/env bash
# Tests of af_lab_workload's measured modes (1D-P): the paced load and the burst state their start
# and end on both clocks and keep their schedule, and the control runs slowly until it is stopped.
# Linux only (the program is); needs jq; no lab, no sensor, no privilege.
# Run: bash native/forge-sensor/tests/lab/lab-workload.test.sh <af_lab_workload>
#
# Scenarios: 1 usage errors; 2 the paced load; 3 the burst; 4 the control; 5 a control that cannot
# keep its rate shows it.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
program="${1:?usage: lab-workload.test.sh <af_lab_workload>}"
command -v jq >/dev/null || { echo "jq not found" >&2; exit 2; }
[[ -x $program ]] || { echo "not executable: $program" >&2; exit 2; }

work="$(mktemp -d "${TMPDIR:-/tmp}/lab-workload-test.XXXXXX")"
work="$(cd -- "$work" && pwd -P)"
mkdir -- "$work/root"
control_pid=""
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit '[[ -z $control_pid ]] || kill "$control_pid" 2>/dev/null; rm -rf -- "$work"'
ledger_init lab-workload.test.sh 1 2 3 4 5
passed=0
failed=0

check() { # check <name> <jq condition> <file>
  if jq -e "$2" "$3" >/dev/null 2>&1; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    ledger_failed 1
    echo "FAIL: $1: $(head -c 600 -- "$3")"
  fi
}
exits() { # exits <name> <expected status> <arg...>
  local name="$1" want="$2" got=0
  shift 2
  "$program" "$@" >"$work/out" 2>"$work/err" || got=$?
  if [[ $got -eq $want ]]; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    ledger_failed 1
    echo "FAIL: $name: exit $got, not $want: $(cat -- "$work/err")"
  fi
}

# Start and end as RFC 3339 with nine digits and as CLOCK_MONOTONIC; the end minus the start is the
# elapsed time reported, on both clocks (UTC within 50 ms: it can be stepped, but not here).
moments='def ns: .monotonic_ns | tonumber;
  def utc: (.utc | sub("\\.[0-9]{9}Z$"; "Z") | fromdateiso8601) * 1e9 + (.utc[20:29] | tonumber);
  ([.start, .end] | all((.utc | test("^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:]{8}\\.[0-9]{9}Z$"))
     and (.monotonic_ns | test("^[0-9]+$"))))'

# usage errors
ledger_begin 1
root="$work/root"
exits "the control needs its files" 2 --root "$root" --control-opens 10
exits "the files need the control" 2 --root "$root" --started-file "$work/s" --stop-file "$work/e"
exits "the control needs both files" 2 --root "$root" --control-opens 10 --stop-file "$work/e"
exits "a control rate of 0" 2 --root "$root" --control-opens 0 --started-file "$work/s" --stop-file "$work/e"
exits "a control rate above 1000" 2 --root "$root" --control-opens 1001 --started-file "$work/s" --stop-file "$work/e"
ledger_end 1

# the paced load
ledger_begin 2
exits "the paced load runs" 0 --root "$root" --rate-opens 1000 --seconds 1
cp -- "$work/out" "$work/rate.json"
check "schema 1.1" '.schema == "agentforge.sensor.lab_open_rate" and .schema_version == "1.1"' "$work/rate.json"
check "its schedule is unchanged: never above the target, at the target rate" \
  '.opens <= 1000 and .opens >= 900 and .failed == 0 and .elapsed_ns >= 900000000' "$work/rate.json"
check "start and end on both clocks" "$moments" "$work/rate.json"
check "end minus start is the elapsed time" \
  "$moments"' and ((.end | ns) - (.start | ns)) == .elapsed_ns' "$work/rate.json"
check "UTC agrees" \
  "$moments"' and (((.end | utc) - (.start | utc) - .elapsed_ns) | fabs) < 50000000' "$work/rate.json"
ledger_end 2

# the burst
ledger_begin 3
exits "the burst runs" 0 --root "$root" --time-opens 2000
cp -- "$work/out" "$work/burst.json"
check "schema 1.1 and its counts" '.schema == "agentforge.sensor.lab_open_timing" and .schema_version == "1.1"
  and .opens == 2000 and .failed == 0' "$work/burst.json"
check "end minus start is the elapsed time" \
  "$moments"' and ((.end | ns) - (.start | ns)) == .elapsed_ns' "$work/burst.json"
ledger_end 3

# the control
ledger_begin 4
"$program" --root "$root" --control-opens 20 --started-file "$work/started" --stop-file "$work/stop" \
  >"$work/control.json" &
control_pid=$!
for _ in $(seq 1 100); do
  [[ -e "$work/started" ]] && break
  sleep 0.05
done
if [[ -e "$work/started" ]]; then passed=$((passed + 1)); else
  failed=$((failed + 1)); ledger_failed 1; echo "FAIL: no started file"
fi
started_pid=$control_pid
sleep 3 # so that a few late wake-ups on a busy computer do not cost 5 %
if kill -0 "$control_pid" 2>/dev/null; then passed=$((passed + 1)); else
  failed=$((failed + 1)); ledger_failed 1; echo "FAIL: the control ended by itself"
fi
touch -- "$work/stop"
status=0
wait "$control_pid" || status=$?
control_pid=""
if [[ $status -eq 0 ]]; then passed=$((passed + 1)); else
  failed=$((failed + 1)); ledger_failed 1; echo "FAIL: the control exited $status"
fi
check "its record" '.schema == "agentforge.sensor.lab_control" and .schema_version == "1.0" and
  .rate_per_second == 20 and .failed == 0 and .stopped_by_file == true' "$work/control.json"
check "its process ID" ".pid == $started_pid" "$work/control.json"
check "at its rate: at least 95 % of the planned pairs, never more than planned" \
  '.planned >= 60 and .planned <= 120 and .operations <= .planned and .operations >= 0.95 * .planned' \
  "$work/control.json"
check "start and end on both clocks" "$moments" "$work/control.json"
ledger_end 4

# a control that is held up shows it
ledger_begin 5
rm -f -- "$work/started" "$work/stop"
"$program" --root "$root" --control-opens 20 --started-file "$work/started" --stop-file "$work/stop" \
  >"$work/held.json" &
control_pid=$!
for _ in $(seq 1 100); do
  [[ -e "$work/started" ]] && break
  sleep 0.05
done
kill -STOP "$control_pid"
sleep 1
kill -CONT "$control_pid"
sleep 0.3
touch -- "$work/stop"
wait "$control_pid" || true
control_pid=""
check "the missed pairs are planned and not done" \
  '.stopped_by_file == true and .operations < 0.6 * .planned' "$work/held.json"
ledger_end 5

printf 'lab-workload tests: %d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
