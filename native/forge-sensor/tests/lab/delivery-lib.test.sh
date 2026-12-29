#!/usr/bin/env bash
# Tests of the lab harness's delivery steps (delivery-lib.sh, delivery-check.jq,
# delivery-check-crashed.jq) with the real binaries and the MOCK collector standing in for the
# privileged loader. Portable: macOS and Linux, no privileges, no lab; registered as a CTest test
# (native/forge-sensor/collector/CMakeLists.txt). Everything sent is a synthetic fixture over TLS 1.3
# on 127.0.0.1 with a development PKI made for the test.
#
#   A. A whole run, finished and reported as the lab scripts do (delivery_finish,
#      delivery_report_run): every line passes and the cleanup removed the keys and the stores but
#      kept the reports; then each check fails on a damaged input (a sequence the receiver lacks, a
#      reported loss, a spool not drained, a missing sensor_stop, too few heartbeats, a duplicated
#      or out-of-order batch). The session checks (delivery_check_sessions, profile smoke) pass
#      with the receiver's per-session records (summary version 2) and fail on damaged ones.
#   B. Receiver outage: the receiver is down while the collector runs and comes back on the same
#      port and state directory; everything arrives once and the collector shows its retries.
#   C. Collector killed and restarted on the same spool: the killed run's stream is contiguous from
#      1 without a sensor_stop, the restarted run's stream is whole, and the session checks
#      (profile restart) attribute each of the receiver's sessions to the run it served.
#   D. delivery_facts reads the loader's summary (1.1 with numbers, 1.2 with decimal strings) as
#      well as the mock collector's, and refuses a 64-bit value in the wrong form for its version.
#   E. A failed export: delivery_finish removes the keys and keeps the stores for diagnosis, and the
#      report says so in FAIL lines.
#   F. A full spool: the smallest spool the configuration accepts and a receiver that is down while
#      the replay runs. The spool drops records and marks them; the receiver comes back while the
#      collector still runs (--hold-ms), and the run passes the reconciliation with EXPECT spool:
#      the loss is reported and marked exactly, and nowhere else. The same run fails the default
#      expectation, and damaged accounts fail the spool checks.
#   G. A full spool at the stop: the receiver comes back only after the pipeline stopped. The
#      stream is accounted for to its last sequence, the spool's loss is marked exactly, and the
#      stop record (stored from the spool's terminal reserve, DC-SEN-036) is stored exactly once
#      and reports the collector's whole spool loss.
#   H. Precision (DC-SEN-038): a stream epoch above 2^53 (9007199254740993, initial_stream_epoch)
#      travels exactly from the configuration through the summary, the receiver and the checks;
#      the neighbouring value 9007199254740992, which a double cannot tell apart, fails them.
#
#   delivery-lib.test.sh MOCK_COLLECTOR TEST_RECEIVER RECEIVER_EXPORT DEV_PKI FIXTURE
#
# Exit codes: 0 pass, 1 a check failed, 2 usage or environment error.
set -euo pipefail

if [[ $# -ne 5 ]]; then
  echo "usage: delivery-lib.test.sh MOCK_COLLECTOR TEST_RECEIVER RECEIVER_EXPORT DEV_PKI FIXTURE" >&2
  exit 2
fi
collector_bin=$1
receiver_bin=$2
export_bin=$3
pki_bin=$4
fixture=$5
command -v jq >/dev/null || {
  echo "delivery-lib.test: jq is required" >&2
  exit 2
}

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/delivery-lib.sh
. "$here/delivery-lib.sh"

# Absolute physical paths without a trailing slash: the configuration refuses empty segments.
temporary_root=${TMPDIR:-/tmp}
work=$(mktemp -d "${temporary_root%/}/agentforge-delivery-lib-XXXXXX")
work=$(cd "$work" && pwd -P)
collector_pids=()
cleanup() {
  for pid in "${collector_pids[@]+"${collector_pids[@]}"}"; do
    kill -KILL "$pid" 2>/dev/null || true
  done
  for dir in "$work"/*/; do
    if [[ -s "${dir}receiver.pid" ]]; then
      delivery_dir=${dir%/}
      delivery_stop_receiver >/dev/null 2>&1 || true
    fi
  done
  rm -rf -- "$work"
}
# The scenario ledger judges at exit that every scenario ran once, in order, to its end: a script
# that stops early with status 0 cannot pass (scripts/testing/scenario-ledger.sh).
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
ledger_on_exit cleanup
ledger_init delivery-lib.test.sh A B C D E F G H

fail() {
  echo "delivery-lib.test: FAIL: $*" >&2
  exit 1
}
pass() { echo "delivery-lib.test: ok: $*"; }

# A short backoff for the tests only: the lab runs keep every delivery default.
fast='"backoff_base_ms":20,"backoff_cap_ms":200'
collector_id=lib-test-collector

# expect_failure NAME CHECK_OUTPUT_FILE: the check must have failed with a FAIL line naming NAME.
expect_failure() {
  grep -q "^FAIL $1" "$2" || fail "expected a failure of '$1', got: $(cat "$2")"
}

# jq_dec PROGRAM [JQ_ARGUMENT...]: jq -c with the decimal helpers (decimal.jq) included, for the
# 64-bit values the summaries and facts carry as decimal strings (DC-SEN-038).
jq_dec() {
  local program=$1
  shift
  jq -c -L "$here" "include \"decimal\"; $program" "$@"
}

# sessions_damaged PROFILE RECEIVERS RUNS [EXITS]: delivery_check_sessions must fail; its output
# is left in $work/sessions-damaged.txt for expect_failure.
sessions_damaged() {
  if delivery_check_sessions "$@" >"$work/sessions-damaged.txt"; then
    return 1
  fi
}

# --- A: a whole run ----------------------------------------------------------------------------
ledger_begin A
delivery_init "$work/a" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
  fail "A: delivery_init"
# shellcheck disable=SC2012 # one known directory: ls -ld shows its mode portably
[[ "$(ls -ld "$work/a" | cut -c1-10)" == drwx------ ]] || fail "A: the delivery directory is not private"
delivery_start_receiver a1 127.0.0.1:0 || fail "A: the receiver did not start"
delivery_write_config mock "$delivery_receiver_port" lib-test-a "$fast"
"$collector_bin" --config "$delivery_dir/collector.json" --fixture "$fixture" --repeat 20 \
  --drain-timeout-ms 30000 --summary "$work/a-collector.json" >"$work/a-collector.out" \
  2>"$work/a-collector.err" || fail "A: the mock collector failed: $(cat "$work/a-collector.err")"
delivery_finish "$work/a-events.ndjson" "$work/a-lifecycle.ndjson"
facts="$(delivery_facts "$work/a-collector.json")"
delivery_report_run "$facts" "$work/a-lifecycle.ndjson" 0 a1 >"$work/a-check.txt" ||
  fail "A: the report has a failure: $(cat "$work/a-check.txt")"
# 4 lines about the finish (export, keys, stores, clean stop), 1 about the receiver, 11 checks.
checks=$(grep -c '^PASS' "$work/a-check.txt")
[[ $checks -eq 16 && $(grep -c . "$work/a-check.txt") -eq 16 ]] ||
  fail "A: expected 16 passing lines and nothing else, got: $(cat "$work/a-check.txt")"
fixture_events=$(grep -c . "$fixture")
[[ $(grep -c . "$work/a-events.ndjson") -eq $((fixture_events * 20)) ]] ||
  fail "A: the export does not hold every replayed event"
pass "A: a whole run reconciles ($checks lines; $((fixture_events * 20)) events)"
[[ ! -e "$work/a/pki" && ! -e "$work/a/spool" && ! -e "$work/a/receiver" ]] ||
  fail "A: keys or stores remain after delivery_finish"
[[ -s "$work/a/export-report.json" && -s "$work/a/a1-summary.json" ]] ||
  fail "A: delivery_finish removed the reports"
pass "A: delivery_finish removed the keys, the spool and the receiver's log and kept the reports"

# Each check must fail when its input is damaged.
damaged() {
  if delivery_check "$1" "${2:-$work/a-lifecycle.ndjson}" "${3:-0}" >"$work/a-damaged.txt"; then
    return 1
  fi
}
damaged "$(jq_dec '.last_sequence |= dec_increment' <<<"$facts")" ||
  fail "A: a sequence the receiver lacks passed"
expect_failure "the receiver holds the stream contiguous" "$work/a-damaged.txt"
damaged "$(jq -c '.spool_loss = "1"' <<<"$facts")" || fail "A: a spool loss passed"
expect_failure "the collector reports no spool or transport loss" "$work/a-damaged.txt"
damaged "$(jq -c '.transport_loss = null' <<<"$facts")" || fail "A: an unknown transport loss passed"
expect_failure "the collector reports no spool or transport loss" "$work/a-damaged.txt"
# A loss written as a number is not a loss of zero (DC-SEN-038: the facts carry strings).
damaged "$(jq -c '.spool_loss = 0' <<<"$facts")" || fail "A: a spool loss as a number passed"
expect_failure "the collector reports no spool or transport loss" "$work/a-damaged.txt"
damaged "$(jq -c '.drained = false | .sender.pending_records = 4' <<<"$facts")" ||
  fail "A: a spool not drained passed"
expect_failure "the collector drained its spool" "$work/a-damaged.txt"
grep -v '"sensor_stop"' "$work/a-lifecycle.ndjson" >"$work/a-no-stop.ndjson"
damaged "$facts" "$work/a-no-stop.ndjson" || fail "A: a stream without sensor_stop passed"
expect_failure "the stream opens with sensor_start and config_loaded and closes" "$work/a-damaged.txt"
damaged "$facts" "$work/a-lifecycle.ndjson" 1000 || fail "A: too few heartbeats passed"
expect_failure "heartbeats were stored" "$work/a-damaged.txt"
cp "$delivery_dir/export-report.json" "$work/a-report.json"
jq -c '.batches.duplicate = 1' "$work/a-report.json" >"$delivery_dir/export-report.json"
damaged "$facts" || fail "A: a duplicated batch passed"
expect_failure "the receiver's log holds no duplicated" "$work/a-damaged.txt"
jq -c '.streams[0].out_of_order_batches = 1' "$work/a-report.json" >"$delivery_dir/export-report.json"
damaged "$facts" || fail "A: an out-of-order batch passed"
expect_failure "the log holds the stream from sequence 1 to the last, in order" "$work/a-damaged.txt"
cp "$work/a-report.json" "$delivery_dir/export-report.json"
pass "A: every damaged input fails its check"

# The session checks of the run (profile smoke): the receiver's summary of version 2 lists the one
# session it served, which carried this run's stream and ended with the collector's ERROR.
a_runs="[$(delivery_run_entry collector false 0 0 "$facts")]"
delivery_check_sessions smoke a1 "$a_runs" >"$work/a-sessions.txt" ||
  fail "A: the session checks failed: $(cat "$work/a-sessions.txt")"
grep -q '^NOTE' "$work/a-sessions.txt" &&
  fail "A: a receiver summary of version 2 must not need the version 1 note: $(cat "$work/a-sessions.txt")"
grep -q "^PASS receiver a1: its session carried the collector run's stream" "$work/a-sessions.txt" ||
  fail "A: the session attribution did not run: $(cat "$work/a-sessions.txt")"
pass "A: the session checks pass ($(grep -c '^PASS' "$work/a-sessions.txt") lines)"
# Each damaged account must fail its session check. The damaged summaries go to an instance named
# m1, so that a1's stays as written.
cp "$delivery_dir/a1-summary.json" "$work/a1-summary.json"
a_damage() { jq -c "$1" "$work/a1-summary.json" >"$delivery_dir/m1-summary.json"; }
a_damage '.errors_received.unknown_collector = 1'
sessions_damaged smoke m1 "$a_runs" || fail "A: an unexpected ERROR code received passed"
expect_failure "(2) receiver m1: the ERROR codes received" "$work/sessions-damaged.txt"
a_damage '.errors_sent.protocol_violation = 1 | .sessions.ended.error_sent = 1'
sessions_damaged smoke m1 "$a_runs" || fail "A: an ERROR sent passed"
expect_failure "(3) receiver m1: the ERROR codes sent" "$work/sessions-damaged.txt"
a_damage '.sessions.ended.error_received = 0 | .sessions.ended.connection_failed = 1
          | .sessions.connection_failures = 1 | .session_records.listed[0].end_reason = "connection_failed"'
sessions_damaged smoke m1 "$a_runs" || fail "A: a reset in a smoke run passed"
expect_failure "(1) receiver m1: its session ends are exactly" "$work/sessions-damaged.txt"
a_damage '.sessions.started = 2 | .sessions.established = 2 | .sessions.connections_accepted = 2'
sessions_damaged smoke m1 "$a_runs" || fail "A: session counts that do not add up passed"
expect_failure "receiver m1: a receiver summary of version 1 or 2" "$work/sessions-damaged.txt"
a_damage '.session_records.listed[0].stream_nonce = "00000000000000000000000000000000"'
sessions_damaged smoke m1 "$a_runs" || fail "A: a session of another stream passed"
expect_failure "receiver m1: its session carried the collector run's stream" "$work/sessions-damaged.txt"
a_damage '.session_records.listed[0].batches.accepted += 1'
sessions_damaged smoke m1 "$a_runs" || fail "A: session records that do not add up passed"
expect_failure "receiver m1: its session records list every session" "$work/sessions-damaged.txt"
a_damage '.batches.duplicate = 1 | .session_records.listed[0].batches.duplicate = 1'
sessions_damaged smoke m1 "$a_runs" || fail "A: a duplicate batch passed"
expect_failure "(8) smoke: nothing answered duplicate" "$work/sessions-damaged.txt"
a_damage '.'
: >"$delivery_dir/m1.crashed"
sessions_damaged smoke m1 "$a_runs" || fail "A: a crash marker in a run without injection passed"
expect_failure "(7) receiver m1: no crash injected" "$work/sessions-damaged.txt"
rm -f -- "$delivery_dir/m1.crashed"
sessions_damaged smoke m1 "[$(delivery_run_entry collector false 0 0 \
  "$(jq -c '.degraded_reasons += ["stop_drain_timeout"]' <<<"$facts")")]" ||
  fail "A: a stop_drain_timeout passed"
expect_failure "(6) collector run collector: an orderly stop" "$work/sessions-damaged.txt"
sessions_damaged smoke m1 "[$(delivery_run_entry collector false 3 0 "$facts")]" ||
  fail "A: a collector exit other than 0 passed"
expect_failure "(6) collector run collector: an orderly stop" "$work/sessions-damaged.txt"
sessions_damaged smoke "m1 a1" "$a_runs" || fail "A: a second receiver instance in a smoke run passed"
expect_failure "the profile is known" "$work/sessions-damaged.txt"
rm -f -- "$delivery_dir/m1-summary.json"
sessions_damaged smoke m1 "$a_runs" || fail "A: a receiver without a summary passed"
expect_failure "(7) receiver m1: no crash injected" "$work/sessions-damaged.txt"
sessions_damaged unknown a1 "$a_runs" || fail "A: an unknown profile passed"
expect_failure "the profile is known" "$work/sessions-damaged.txt"
pass "A: every damaged session account fails its session check"

ledger_end A

# --- B: the receiver is down while the collector runs ---------------------------------------
ledger_begin B
delivery_init "$work/b" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
  fail "B: delivery_init"
delivery_start_receiver b1 127.0.0.1:0 || fail "B: the receiver did not start"
port=$delivery_receiver_port
delivery_stop_receiver || fail "B: the first receiver did not stop cleanly"
delivery_write_config mock "$port" lib-test-b "$fast"
"$collector_bin" --config "$delivery_dir/collector.json" --fixture "$fixture" --repeat 20 \
  --drain-timeout-ms 60000 --summary "$work/b-collector.json" >"$work/b-collector.out" \
  2>"$work/b-collector.err" &
collector_pids+=($!)
sleep 1 # the collector spools and retries while nothing listens
kill -0 "${collector_pids[0]}" 2>/dev/null || fail "B: the collector ended while the receiver was down"
delivery_start_receiver b2 "127.0.0.1:$port" || fail "B: the receiver did not come back"
wait "${collector_pids[0]}" || fail "B: the collector did not drain: $(cat "$work/b-collector.err")"
collector_pids=()
delivery_stop_receiver || fail "B: the second receiver did not stop cleanly"
delivery_check_receiver b2 >"$work/b-receiver.txt" || fail "B: $(cat "$work/b-receiver.txt")"
delivery_export "$work/b-events.ndjson" "$work/b-lifecycle.ndjson" || fail "B: the export failed"
facts="$(delivery_facts "$work/b-collector.json")"
delivery_check "$facts" "$work/b-lifecycle.ndjson" 0 >"$work/b-check.txt" ||
  fail "B: the reconciliation failed after the outage: $(cat "$work/b-check.txt")"
jq -e '.sender.connect_attempts > .sender.sessions' "$work/b-collector.json" >/dev/null ||
  fail "B: the collector shows no failed attempt while the receiver was down"
delivery_cleanup || fail "B: the cleanup failed"
pass "B: after the outage the stream is whole ($(jq -c '.sender | {connect_attempts, sessions}' "$work/b-collector.json"))"

ledger_end B

# --- C: the collector is killed, then restarted on the same spool ------------------------------
ledger_begin C
delivery_init "$work/c" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
  fail "C: delivery_init"
delivery_start_receiver c1 127.0.0.1:0 || fail "C: the receiver did not start"
delivery_write_config mock "$delivery_receiver_port" lib-test-c "$fast"
"$collector_bin" --config "$delivery_dir/collector.json" --fixture "$fixture" --repeat 200000 \
  --ready-file "$work/c1.ready" >"$work/c1.out" 2>"$work/c1.err" &
collector_pids+=($!)
for _ in $(seq 1 200); do
  [[ -s "$work/c1.ready" ]] && break
  sleep 0.1
done
[[ -s "$work/c1.ready" ]] || fail "C: the first collector did not start"
sleep 0.5
kill -0 "${collector_pids[0]}" 2>/dev/null || fail "C: the first collector ended before the kill"
kill -KILL "${collector_pids[0]}"
status=0
wait "${collector_pids[0]}" || status=$?
collector_pids=()
[[ $status -eq 137 ]] || fail "C: the first collector should die of SIGKILL, got $status"
"$collector_bin" --config "$delivery_dir/collector.json" --fixture "$fixture" --repeat 1 \
  --drain-timeout-ms 60000 --summary "$work/c2-collector.json" >"$work/c2.out" 2>"$work/c2.err" ||
  fail "C: the restarted collector did not drain: $(cat "$work/c2.err")"
delivery_stop_receiver || fail "C: the receiver did not stop cleanly"
delivery_export "$work/c-events.ndjson" "$work/c-lifecycle.ndjson" || fail "C: the export failed"
facts="$(delivery_facts "$work/c2-collector.json")"
epoch=$(jq -r '.stream_epoch' <<<"$facts")
boot=$(jq -r '.boot_id' <<<"$facts")
# The epochs are decimal strings, compared and decremented as such (DC-SEN-038).
# shellcheck disable=SC2016 # a jq program: $e is jq's variable
jq_dec 'dec_cmp($e; "2") >= 0' -e -n --arg e "$epoch" >/dev/null ||
  fail "C: the restart must take a later stream epoch, got $epoch"
# shellcheck disable=SC2016 # a jq program: $e is jq's variable
killed_epoch=$(jq_dec '$e | dec_decrement' -r -n --arg e "$epoch")
delivery_check "$facts" "$work/c-lifecycle.ndjson" 0 >"$work/c-check.txt" ||
  fail "C: the restarted run does not reconcile: $(cat "$work/c-check.txt")"
delivery_check_crashed "$boot" "$killed_epoch" "$work/c-lifecycle.ndjson" >"$work/c-crashed.txt" ||
  fail "C: the killed run's stream: $(cat "$work/c-crashed.txt")"
# The check of a killed stream must fail on a stream that did stop.
delivery_check_crashed "$boot" "$epoch" "$work/c-lifecycle.ndjson" >"$work/c-damaged.txt" &&
  fail "C: a stream with sensor_stop passed as killed"
expect_failure "the killed run's stream has no sensor_stop" "$work/c-damaged.txt"
# The session checks (profile restart): the receiver's records attribute the killed run's
# session(s) to its stream and the last one to the restarted run's (DEC-1D-57). The killed run's
# session ended peer_closed or, after a reset, connection_failed: either is accepted here, and only
# for that session.
c_runs="[$(delivery_run_entry killed true 137 137),$(delivery_run_entry restarted false 0 0 "$facts")]"
delivery_check_sessions restart c1 "$c_runs" >"$work/c-sessions.txt" ||
  fail "C: the session checks failed: $(cat "$work/c-sessions.txt")"
grep -q "^PASS receiver c1: the killed run's sessions" "$work/c-sessions.txt" ||
  fail "C: the killed run's sessions were not attributed: $(cat "$work/c-sessions.txt")"
cp "$delivery_dir/c1-summary.json" "$work/c1-summary.json"
# A reset of the killed run's session (connection_failed instead of peer_closed): accepted with the
# kill established, refused when the kill is not, or when the reset is the restarted run's session.
jq -c '(.session_records.listed[0].end_reason) as $was
       | if $was == "peer_closed" then
           .sessions.ended.peer_closed -= 1 | .sessions.ended.connection_failed += 1
           | .sessions.connection_failures += 1 | .session_records.listed[0].end_reason = "connection_failed"
         else . end' "$work/c1-summary.json" >"$delivery_dir/m1-summary.json"
delivery_check_sessions restart m1 "$c_runs" >"$work/c-reset.txt" ||
  fail "C: a reset of the killed run's session failed: $(cat "$work/c-reset.txt")"
grep -q "^PASS (8) restart (DEC-1D-57)" "$work/c-reset.txt" ||
  fail "C: the reset rule did not run: $(cat "$work/c-reset.txt")"
sessions_damaged restart m1 "[$(delivery_run_entry killed true 143 137),$(delivery_run_entry restarted false 0 0 "$facts")]" ||
  fail "C: a reset without the kill established passed"
expect_failure "(8) restart (DEC-1D-57)" "$work/sessions-damaged.txt"
jq -c '(.sessions.started) as $n
       | .session_records.listed |= (map(.end_reason = "peer_closed")
           | .[-1].end_reason = "connection_failed" | .[-1].error = null)
       | .sessions.ended.error_received = 0 | .sessions.ended.connection_failed = 1
       | .sessions.ended.peer_closed = ($n - 1) | .sessions.connection_failures = 1
       | .errors_received = (.errors_received | map_values(0))' \
  "$work/c1-summary.json" >"$delivery_dir/m1-summary.json"
sessions_damaged restart m1 "$c_runs" || fail "C: a reset of the restarted run's session passed"
expect_failure "receiver m1: the restarted run's last session" "$work/sessions-damaged.txt"
# The same reset in a summary of version 1 (counts only) cannot be attributed: refused.
jq -c '.version = 1 | del(.session_records)
       | if .sessions.ended.connection_failed == 0 then
           .sessions.ended.peer_closed -= 1 | .sessions.ended.connection_failed += 1
           | .sessions.connection_failures += 1
         else . end' "$work/c1-summary.json" >"$delivery_dir/m1-summary.json"
sessions_damaged restart m1 "$c_runs" || fail "C: an unattributable reset passed"
expect_failure "(8) restart (DEC-1D-57)" "$work/sessions-damaged.txt"
# A killed session of another epoch than the one before the restarted run's: refused.
jq_dec '.session_records.listed[0].stream_epoch |= dec_increment' "$work/c1-summary.json" \
  >"$delivery_dir/m1-summary.json"
sessions_damaged restart m1 "$c_runs" || fail "C: a killed session of another epoch passed"
expect_failure "receiver m1: the killed run's sessions" "$work/sessions-damaged.txt"
# The killed run must have died of SIGKILL and written no summary.
sessions_damaged restart c1 "[$(delivery_run_entry killed true 0 137 "$facts"),$(delivery_run_entry restarted false 0 0 "$facts")]" ||
  fail "C: a killed run that exited 0 with a summary passed"
expect_failure "(7) collector run killed: killed by SIGKILL" "$work/sessions-damaged.txt"
rm -f -- "$delivery_dir/m1-summary.json"
delivery_cleanup || fail "C: the cleanup failed"
# The unpaced replay outruns the pipeline, which marks what it drops (pipeline stage): reported.
note=$(grep '^NOTE' "$work/c-crashed.txt" || true)
pass "C: killed run (epoch $killed_epoch) contiguous without sensor_stop; restarted run (epoch $epoch) whole; sessions attributed ($(jq -c '[.session_records.listed[] | {stream_epoch, end_reason}]' "$work/c1-summary.json"))${note:+; $note}"

ledger_end C

# --- D: delivery_facts reads every summary form ------------------------------------------------
ledger_begin D
# The loader's summary 1.1 (before DC-SEN-038) wrote the 64-bit values as JSON numbers: read for the
# preserved evidence, as long as they are exact safe-range integers.
cat >"$work/loader-summary-1.1.json" <<'EOF'
{"schema":"agentforge.sensor.lab_smoke_summary","schema_version":"1.1",
 "collector_id":"lab-forge-sensor","boot_id":"0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6",
 "last_sequence":"42","stop_reason":"SIGINT","final_state":"stopped","degraded_reasons":[],
 "delivery":{"stream":{"boot_id":"0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6","stream_epoch":3,
  "stream_nonce":"0123456789abcdef0123456789abcdef","last_sequence":42},"drained":true,
  "sender":{"pending_records":0},"spool_loss":0,"transport_loss":0,"degraded_reasons":[]}}
EOF
# 1.2 writes them as canonical decimal strings.
jq -c '.schema_version = "1.2" | .delivery.stream.stream_epoch = "3"
       | .delivery.stream.last_sequence = "42" | .delivery.spool_loss = "0"
       | .delivery.transport_loss = "0"' "$work/loader-summary-1.1.json" \
  >"$work/loader-summary-1.2.json"
# 1.3 (I-3) only adds delivery.spool, the commit-state counters: read like 1.2.
jq -c '.schema_version = "1.3" | .delivery.spool = {"commit_state_writes": "5"}' \
  "$work/loader-summary-1.2.json" >"$work/loader-summary-1.3.json"
# 1.4 (1D-P) adds window, queue and delivery.latency_log: read like 1.3.
jq -c '.schema_version = "1.4" | .queue = {"capacity": 4096, "policy": "drop_newest"}
       | .delivery.latency_log = {"samples": 5, "not_kept": 0, "lifecycle_numbers_not_kept": 0}' \
  "$work/loader-summary-1.3.json" >"$work/loader-summary-1.4.json"
for form in 1.1 1.2 1.3 1.4; do
  jq -e --arg form "$form" '.summary == "agentforge.sensor.lab_smoke_summary \($form)"
         and .collector_id == "lab-forge-sensor" and .stream_epoch == "3"
         and .stream_nonce == "0123456789abcdef0123456789abcdef" and .last_sequence == "42"
         and .drained == true and .spool_loss == "0" and .transport_loss == "0"
         and .sender.pending_records == 0 and .stop_reason == "SIGINT"
         and .final_state == "stopped" and .degraded_reasons == []' \
    <<<"$(delivery_facts "$work/loader-summary-$form.json")" >/dev/null ||
    fail "D: delivery_facts misread the loader's summary $form: $(delivery_facts "$work/loader-summary-$form.json")"
done
# Each form refuses the other's representation, and an unknown version is read as nothing.
d_refused() { # SUMMARY_FILE JQ_FILTER WHAT: the facts of the damaged summary must have a null field
  jq -c "$2" "$1" >"$work/loader-summary-damaged.json"
  jq -e "$3 == null" <<<"$(delivery_facts "$work/loader-summary-damaged.json")" >/dev/null ||
    fail "D: delivery_facts accepted $2 ($3 = $(delivery_facts "$work/loader-summary-damaged.json" | jq -c "$3"))"
}
d_refused "$work/loader-summary-1.2.json" '.delivery.stream.stream_epoch = 3' .stream_epoch
d_refused "$work/loader-summary-1.2.json" '.delivery.spool_loss = 0' .spool_loss
d_refused "$work/loader-summary-1.2.json" '.delivery.stream.last_sequence = "042"' .last_sequence
d_refused "$work/loader-summary-1.2.json" '.delivery.stream.stream_epoch = "18446744073709551616"' \
  .stream_epoch
d_refused "$work/loader-summary-1.2.json" '.schema_version = "1.5"' .stream_epoch
d_refused "$work/loader-summary-1.3.json" '.delivery.spool_loss = 0' .spool_loss
d_refused "$work/loader-summary-1.2.json" 'del(.schema_version)' .last_sequence
d_refused "$work/loader-summary-1.1.json" '.delivery.stream.stream_epoch = 3.5' .stream_epoch
d_refused "$work/loader-summary-1.1.json" '.delivery.stream.stream_epoch = -1' .stream_epoch
# Above 2^53 - 1 a number may already have lost precision: refused, the exact string accepted.
sed 's/"stream_epoch":3,/"stream_epoch":9007199254740993,/' "$work/loader-summary-1.1.json" \
  >"$work/loader-summary-big.json"
jq -e '.stream_epoch == null' <<<"$(delivery_facts "$work/loader-summary-big.json")" >/dev/null ||
  fail "D: a 1.1 epoch above 2^53 - 1 was accepted"
jq -c '.delivery.stream.stream_epoch = "9007199254740993"' "$work/loader-summary-1.2.json" \
  >"$work/loader-summary-big.json"
jq -e '.stream_epoch == "9007199254740993"' <<<"$(delivery_facts "$work/loader-summary-big.json")" \
  >/dev/null || fail "D: a 1.2 epoch above 2^53 was not read exactly"
# The mock collector's summary: version 1 wrote numbers, version 2 strings.
cat >"$work/mock-summary-1.json" <<'EOF'
{"format":"agentforge.sensor.mock_collector_summary","version":1,"collector_id":"lib-test",
 "boot_id":"0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6","stream_epoch":2,
 "stream_nonce":"0123456789abcdef0123456789abcdef","last_sequence":7,"drained":true,
 "sender":{"pending_records":0},"loss":{"spool":0,"transport":0},"degraded_reasons":[]}
EOF
jq -c '.version = 2 | .stream_epoch = "2" | .last_sequence = "7" | .loss = {spool: "0", transport: "0"}' \
  "$work/mock-summary-1.json" >"$work/mock-summary-2.json"
for version in 1 2; do
  jq -e --arg v "$version" '.summary == "agentforge.sensor.mock_collector_summary \($v)"
         and .stream_epoch == "2" and .last_sequence == "7" and .spool_loss == "0"
         and .transport_loss == "0" and .stop_reason == null' \
    <<<"$(delivery_facts "$work/mock-summary-$version.json")" >/dev/null ||
    fail "D: delivery_facts misread the mock collector's summary $version"
done
d_refused "$work/mock-summary-2.json" '.stream_epoch = 2' .stream_epoch
d_refused "$work/mock-summary-2.json" '.loss.transport = 0' .transport_loss
d_refused "$work/mock-summary-2.json" '.version = 3' .last_sequence
pass "D: delivery_facts reads the loader's summaries 1.1 and 1.2 and the mock collector's 1 and 2, and refuses a 64-bit value in the wrong form"

ledger_end D

# --- E: a failed export keeps the stores for diagnosis -----------------------------------------
ledger_begin E
delivery_init "$work/e" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
  fail "E: delivery_init"
delivery_start_receiver e1 127.0.0.1:0 || fail "E: the receiver did not start"
delivery_export_bin=false # the export fails
delivery_finish "$work/e-events.ndjson" "$work/e-lifecycle.ndjson" 2>"$work/e-finish.err"
delivery_export_bin=$export_bin
[[ $delivery_export_ok -eq 0 && $delivery_keys_removed -eq 1 && $delivery_stores_removed -eq 0 &&
  $delivery_receiver_clean -eq 1 ]] ||
  fail "E: delivery_finish misreported a failed export ($delivery_export_ok $delivery_keys_removed $delivery_stores_removed $delivery_receiver_clean)"
[[ ! -e "$work/e/pki" && -d "$work/e/receiver" ]] ||
  fail "E: a failed export must remove the keys and keep the receiver's log"
grep -q "the export of the receiver's log failed" "$work/e-finish.err" ||
  fail "E: delivery_finish did not say that the export failed"
if delivery_report_run '{}' "$work/e-lifecycle.ndjson" 0 e1 >"$work/e-report.txt"; then
  fail "E: the report of a failed export passed"
fi
expect_failure "the receiver's log was exported" "$work/e-report.txt"
expect_failure "the spool and the receiver's log were removed after the export" "$work/e-report.txt"
grep -q "^PASS the development PKI, private keys included, was removed" "$work/e-report.txt" ||
  fail "E: the report does not say that the keys were removed: $(cat "$work/e-report.txt")"
delivery_remove_stores || fail "E: the stores could not be removed"
pass "E: a failed export removes the keys, keeps the stores and fails the report"

ledger_end E

# --- F: the spool fills while the receiver is down; the loss is reported and marked exactly -----
ledger_begin F
# The smallest spool budget and segment the configuration accepts (the budget holds a segment, two
# loss-marker slots and the terminal reserve, DC-SEN-036), and batches small enough for it.
small_spool='"budget_bytes":32768,"segment_bytes":8192,"max_payload_bytes":4096'
small_batches="$fast,\"batch_max_bytes\":4096"
delivery_init "$work/f" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
  fail "F: delivery_init"
delivery_start_receiver f1 127.0.0.1:0 || fail "F: the receiver did not start"
port=$delivery_receiver_port
delivery_stop_receiver || fail "F: the first receiver did not stop cleanly"
delivery_write_config mock "$port" lib-test-f "$small_batches" "$small_spool"
# The replay ends at once and fills the spool; the hold keeps the pipeline (and its heartbeats)
# running for 6 s after it, so that the loss is reported in the stream after the receiver is back.
"$collector_bin" --config "$delivery_dir/collector.json" --fixture "$fixture" --repeat 20 \
  --hold-ms 6000 --drain-timeout-ms 30000 --summary "$work/f-collector.json" \
  >"$work/f-collector.out" 2>"$work/f-collector.err" &
collector_pids+=($!)
sleep 1.5
kill -0 "${collector_pids[0]}" 2>/dev/null || fail "F: the collector ended while the receiver was down"
delivery_start_receiver f2 "127.0.0.1:$port" || fail "F: the receiver did not come back"
wait "${collector_pids[0]}" || fail "F: the collector did not drain: $(cat "$work/f-collector.err")"
collector_pids=()
delivery_finish "$work/f-events.ndjson" "$work/f-lifecycle.ndjson"
facts="$(delivery_facts "$work/f-collector.json")"
delivery_report_run "$facts" "$work/f-lifecycle.ndjson" 1 f2 spool >"$work/f-check.txt" ||
  fail "F: the report has a failure: $(cat "$work/f-check.txt")"
[[ $(grep -c '^PASS' "$work/f-check.txt") -eq 16 && $(grep -c . "$work/f-check.txt") -eq 16 ]] ||
  fail "F: expected 16 passing lines and nothing else, got: $(cat "$work/f-check.txt")"
markers=$(jq -c '[.loss_markers.listed[] | "\(.from_sequence)..\(.to_sequence)"]' \
  "$delivery_dir/export-report.json")
pass "F: a full spool's loss is reported and marked exactly ($(jq -c '{last_sequence, spool_loss}' <<<"$facts"); spool markers $markers)"

# The same run must fail the default expectation (no loss anywhere).
if delivery_check "$facts" "$work/f-lifecycle.ndjson" 1 >"$work/f-damaged.txt"; then
  fail "F: a run with spool loss passed the expectation of no loss"
fi
expect_failure "the collector reports no spool or transport loss" "$work/f-damaged.txt"
expect_failure "no loss was marked in the stream" "$work/f-damaged.txt"
expect_failure "the stop record reports zero loss at every stage" "$work/f-damaged.txt"
# Damaged accounts must fail the spool checks.
damaged_spool() {
  if delivery_check "$1" "${2:-$work/f-lifecycle.ndjson}" 1 spool >"$work/f-damaged.txt"; then
    return 1
  fi
}
damaged_spool "$(jq_dec '.spool_loss |= dec_increment' <<<"$facts")" ||
  fail "F: a spool loss larger than the marked one passed"
expect_failure "the loss marked in the stream is the spool's" "$work/f-damaged.txt"
expect_failure "the stop record reports the collector's spool loss" "$work/f-damaged.txt"
damaged_spool "$(jq -c '.transport_loss = "1"' <<<"$facts")" || fail "F: a transport loss passed"
expect_failure "the collector reports spool loss and no transport loss" "$work/f-damaged.txt"
# The heartbeats after the receiver came back report the loss in a loss_marker record (stage
# spool); the same record with another stage must fail.
jq -e -s 'any(.[]; .lifecycle_type == "loss_marker" and .loss_marker.stage == "spool")' \
  "$work/f-lifecycle.ndjson" >/dev/null || fail "F: no loss_marker record reports the spool's loss"
jq -c 'if .lifecycle_type == "loss_marker" then .loss_marker.stage = "pipeline" else . end' \
  "$work/f-lifecycle.ndjson" >"$work/f-pipeline-loss.ndjson"
damaged_spool "$facts" "$work/f-pipeline-loss.ndjson" ||
  fail "F: a loss_marker record of another stage passed"
expect_failure "the loss marked in the stream is the spool's" "$work/f-damaged.txt"
cp "$delivery_dir/export-report.json" "$work/f-report.json"
jq -c '.loss_markers.listed[0].stage = "pipeline"' "$work/f-report.json" \
  >"$delivery_dir/export-report.json"
damaged_spool "$facts" || fail "F: a loss marker of another stage passed"
expect_failure "the loss marked in the stream is the spool's" "$work/f-damaged.txt"
jq -c '.loss_markers.truncated = true' "$work/f-report.json" >"$delivery_dir/export-report.json"
damaged_spool "$facts" || fail "F: a truncated list of loss markers passed"
expect_failure "the loss marked in the stream is the spool's" "$work/f-damaged.txt"
cp "$work/f-report.json" "$delivery_dir/export-report.json"
pass "F: the run fails the expectation of no loss, and every damaged account fails a spool check"

ledger_end F

# --- G: the receiver comes back only after the stop: the stop record is stored and exact -------
ledger_begin G
delivery_init "$work/g" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
  fail "G: delivery_init"
delivery_start_receiver g1 127.0.0.1:0 || fail "G: the receiver did not start"
port=$delivery_receiver_port
delivery_stop_receiver || fail "G: the first receiver did not stop cleanly"
delivery_write_config mock "$port" lib-test-g "$small_batches" "$small_spool"
# No hold: the pipeline stops as soon as the replay ends, while the spool is full, and the
# collector then waits for its drain.
"$collector_bin" --config "$delivery_dir/collector.json" --fixture "$fixture" --repeat 20 \
  --drain-timeout-ms 30000 --summary "$work/g-collector.json" >"$work/g-collector.out" \
  2>"$work/g-collector.err" &
collector_pids+=($!)
sleep 3
kill -0 "${collector_pids[0]}" 2>/dev/null || fail "G: the collector ended while the receiver was down"
delivery_start_receiver g2 "127.0.0.1:$port" || fail "G: the receiver did not come back"
wait "${collector_pids[0]}" || fail "G: the collector did not drain: $(cat "$work/g-collector.err")"
collector_pids=()
delivery_finish "$work/g-events.ndjson" "$work/g-lifecycle.ndjson"
facts="$(delivery_facts "$work/g-collector.json")"
delivery_report_run "$facts" "$work/g-lifecycle.ndjson" 0 g2 spool >"$work/g-check.txt" ||
  fail "G: the report has a failure: $(cat "$work/g-check.txt")"
for name in "the collector reports spool loss and no transport loss" \
  "the receiver holds the stream contiguous" "every sequence number is accounted for once" \
  "the loss marked in the stream is the spool's" "the stop record reports the collector's spool loss"; do
  grep -q "^PASS $name" "$work/g-check.txt" ||
    fail "G: '$name' did not pass: $(cat "$work/g-check.txt")"
done
# DC-SEN-036: the queue was drained and the sink sealed before the stop record, which the spool
# then stored from its terminal reserve although it was full.
jq -e -s 'map(select(.lifecycle_type == "sensor_stop")) | length == 1' \
  "$work/g-lifecycle.ndjson" >/dev/null || fail "G: the stream has no single sensor_stop record"
pass "G: with the spool full at shutdown, the stop record is stored and reports the whole spool loss ($(jq -c '{last_sequence, spool_loss}' <<<"$facts"))"

ledger_end G

# --- H: a stream epoch above 2^53 travels exactly (DC-SEN-038) ---------------------------------
ledger_begin H
# 9007199254740993 = 2^53 + 1, the first integer a double cannot represent: read as a JSON number
# it becomes 9007199254740992. The configuration takes it as a decimal string.
big_epoch=9007199254740993
near_epoch=9007199254740992
delivery_init "$work/h" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
  fail "H: delivery_init"
delivery_start_receiver h1 127.0.0.1:0 || fail "H: the receiver did not start"
delivery_write_config mock "$delivery_receiver_port" lib-test-h "$fast"
jq --arg epoch "$big_epoch" '.pipeline.initial_stream_epoch = $epoch' "$delivery_dir/collector.json" \
  >"$delivery_dir/collector-h.json"
mv -- "$delivery_dir/collector-h.json" "$delivery_dir/collector.json"
"$collector_bin" --config "$delivery_dir/collector.json" --fixture "$fixture" --repeat 2 \
  --drain-timeout-ms 30000 --summary "$work/h-collector.json" >"$work/h-collector.out" \
  2>"$work/h-collector.err" || fail "H: the mock collector failed: $(cat "$work/h-collector.err")"
delivery_finish "$work/h-events.ndjson" "$work/h-lifecycle.ndjson"
# The text of the summary, the receiver's summary and the export, not a parsed number.
grep -Eq "\"stream_epoch\": *\"$big_epoch\"" "$work/h-collector.json" ||
  fail "H: the collector's summary does not carry the epoch exactly: $(cat "$work/h-collector.json")"
grep -Eq "\"stream_epoch\": *\"$big_epoch\"" "$delivery_dir/h1-summary.json" ||
  fail "H: the receiver's session record does not carry the epoch exactly"
grep -Eq "\"stream_epoch\": *\"$big_epoch\"" "$delivery_dir/export-report.json" ||
  fail "H: the export report does not carry the epoch exactly"
facts="$(delivery_facts "$work/h-collector.json")"
[[ "$(jq -r '.stream_epoch' <<<"$facts")" == "$big_epoch" ]] ||
  fail "H: delivery_facts did not read the epoch exactly: $facts"
delivery_report_run "$facts" "$work/h-lifecycle.ndjson" 0 h1 >"$work/h-check.txt" ||
  fail "H: the report has a failure: $(cat "$work/h-check.txt")"
h_runs="[$(delivery_run_entry collector false 0 0 "$facts")]"
delivery_check_sessions smoke h1 "$h_runs" >"$work/h-sessions.txt" ||
  fail "H: the session checks failed: $(cat "$work/h-sessions.txt")"
# The neighbouring epoch, equal to the true one once both are doubles, must fail.
near="$(jq -c --arg e "$near_epoch" '.stream_epoch = $e' <<<"$facts")"
if delivery_check "$near" "$work/h-lifecycle.ndjson" 0 >"$work/h-damaged.txt"; then
  fail "H: the epoch $near_epoch passed for a stream of epoch $big_epoch"
fi
expect_failure "the receiver holds the stream contiguous" "$work/h-damaged.txt"
sessions_damaged smoke h1 "[$(delivery_run_entry collector false 0 0 "$near")]" ||
  fail "H: the session checks passed the epoch $near_epoch"
expect_failure "receiver h1: its session carried the collector run's stream" "$work/sessions-damaged.txt"
if delivery_check_crashed "$(jq -r '.boot_id' <<<"$facts")" "$near_epoch" "$work/h-lifecycle.ndjson" \
  >"$work/h-damaged.txt"; then
  fail "H: the killed-stream check found a stream of epoch $near_epoch"
fi
# The decimal helpers at the boundaries of the range.
jq_dec '("9007199254740993" | dec_decrement) == "9007199254740992"
  and ("9007199254740992" | dec_increment) == "9007199254740993"
  and ("18446744073709551615" | dec_increment) == null and ("0" | dec_decrement) == null
  and ("18446744073709551616" | dec_canonical | not) and ("01" | dec_canonical | not)
  and dec_cmp("9007199254740993"; "9007199254740992") == 1 and dec_cmp("10"; "9") == 1
  and (9007199254740992 | dec_of_count) == null and (9007199254740991 | dec_of_count) == "9007199254740991"
  and ("100" | dec_decrement) == "99" and ("99" | dec_increment) == "100"' -e -n >/dev/null ||
  fail "H: the decimal helpers are wrong at the boundaries"
pass "H: the epoch $big_epoch travels exactly and $near_epoch fails every check that compares it"

ledger_end H
echo "delivery-lib.test: PASS"
