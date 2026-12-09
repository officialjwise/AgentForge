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
#      or out-of-order batch).
#   B. Receiver outage: the receiver is down while the collector runs and comes back on the same
#      port and state directory; everything arrives once and the collector shows its retries.
#   C. Collector killed and restarted on the same spool: the killed run's stream is contiguous from
#      1 without a sensor_stop, the restarted run's stream is whole.
#   D. delivery_facts reads the loader's summary as well as the mock collector's.
#   E. A failed export: delivery_finish removes the keys and keeps the stores for diagnosis, and the
#      report says so in FAIL lines.
#   F. A full spool: the smallest spool the configuration accepts and a receiver that is down while
#      the replay runs. The spool drops records and marks them; the receiver comes back while the
#      collector still runs (--hold-ms), and the run passes the reconciliation with EXPECT spool:
#      the loss is reported and marked exactly, and nowhere else. The same run fails the default
#      expectation, and damaged accounts fail the spool checks.
#   G. A full spool at the stop: the receiver comes back only after the pipeline stopped. Whatever
#      the spool dropped, the stop record possibly included, is covered by its markers: the stream
#      is accounted for to its last sequence, and only the two checks of the stop may fail.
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
trap cleanup EXIT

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

# --- A: a whole run ----------------------------------------------------------------------------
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
damaged "$(jq -c '.last_sequence += 1' <<<"$facts")" ||
  fail "A: a sequence the receiver lacks passed"
expect_failure "the receiver holds the stream contiguous" "$work/a-damaged.txt"
damaged "$(jq -c '.spool_loss = 1' <<<"$facts")" || fail "A: a spool loss passed"
expect_failure "the collector reports no spool or transport loss" "$work/a-damaged.txt"
damaged "$(jq -c '.transport_loss = null' <<<"$facts")" || fail "A: an unknown transport loss passed"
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

# --- B: the receiver is down while the collector runs ---------------------------------------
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

# --- C: the collector is killed, then restarted on the same spool ------------------------------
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
[[ $epoch -ge 2 ]] || fail "C: the restart must take a later stream epoch, got $epoch"
delivery_check "$facts" "$work/c-lifecycle.ndjson" 0 >"$work/c-check.txt" ||
  fail "C: the restarted run does not reconcile: $(cat "$work/c-check.txt")"
delivery_check_crashed "$boot" $((epoch - 1)) "$work/c-lifecycle.ndjson" >"$work/c-crashed.txt" ||
  fail "C: the killed run's stream: $(cat "$work/c-crashed.txt")"
# The check of a killed stream must fail on a stream that did stop.
delivery_check_crashed "$boot" "$epoch" "$work/c-lifecycle.ndjson" >"$work/c-damaged.txt" &&
  fail "C: a stream with sensor_stop passed as killed"
expect_failure "the killed run's stream has no sensor_stop" "$work/c-damaged.txt"
delivery_cleanup || fail "C: the cleanup failed"
# The unpaced replay outruns the pipeline, which marks what it drops (pipeline stage): reported.
note=$(grep '^NOTE' "$work/c-crashed.txt" || true)
pass "C: killed run (epoch $((epoch - 1))) contiguous without sensor_stop; restarted run (epoch $epoch) whole${note:+; $note}"

# --- D: delivery_facts reads the loader's summary --------------------------------------------
cat >"$work/loader-summary.json" <<'EOF'
{"schema":"agentforge.sensor.lab_smoke_summary","collector_id":"lab-forge-sensor",
 "boot_id":"0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6","last_sequence":"42",
 "delivery":{"stream":{"boot_id":"0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6","stream_epoch":3,
  "last_sequence":42},"drained":true,"sender":{"pending_records":0},"spool_loss":0,
  "transport_loss":0,"degraded_reasons":[]}}
EOF
jq -e '.collector_id == "lab-forge-sensor" and .stream_epoch == 3 and .last_sequence == 42
       and .drained == true and .spool_loss == 0 and .transport_loss == 0
       and .sender.pending_records == 0' <<<"$(delivery_facts "$work/loader-summary.json")" \
  >/dev/null || fail "D: delivery_facts misread the loader's summary"
pass "D: delivery_facts reads the loader's summary"

# --- E: a failed export keeps the stores for diagnosis -----------------------------------------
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

# --- F: the spool fills while the receiver is down; the loss is reported and marked exactly -----
# The smallest spool budget and segment the configuration accepts, and batches small enough for it.
small_spool='"budget_bytes":16384,"segment_bytes":8192,"max_payload_bytes":4096'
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
damaged_spool "$(jq -c '.spool_loss += 1' <<<"$facts")" ||
  fail "F: a spool loss larger than the marked one passed"
expect_failure "the loss marked in the stream is the spool's" "$work/f-damaged.txt"
expect_failure "the stop record reports the collector's spool loss" "$work/f-damaged.txt"
damaged_spool "$(jq -c '.transport_loss = 1' <<<"$facts")" || fail "F: a transport loss passed"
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

# --- G: the receiver comes back only after the stop: the trailing loss is marked, not silent ----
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
delivery_report_run "$facts" "$work/g-lifecycle.ndjson" 0 g2 spool >"$work/g-check.txt" || true
for name in "the collector reports spool loss and no transport loss" \
  "the receiver holds the stream contiguous" "every sequence number is accounted for once" \
  "the loss marked in the stream is the spool's"; do
  grep -q "^PASS $name" "$work/g-check.txt" ||
    fail "G: '$name' did not pass: $(cat "$work/g-check.txt")"
done
unexpected=$(grep '^FAIL' "$work/g-check.txt" |
  grep -v -e '^FAIL the stream opens with sensor_start' -e '^FAIL the stop record reports' || true)
[[ -z "$unexpected" ]] || fail "G: a check other than the two of the stop failed: $unexpected"
last=$(jq -r '.last_sequence' <<<"$facts")
if grep -q '^FAIL the stream opens with sensor_start' "$work/g-check.txt"; then
  # The stream lacks its stop record: a spool marker must cover the last sequence.
  jq -e --arg boot "$(jq -r '.boot_id' <<<"$facts")" --argjson last "$last" \
    '[.loss_markers.listed[] | select(.boot_id == $boot and .stage == "spool"
      and (.from_sequence | tonumber) <= $last and $last <= (.to_sequence | tonumber))]
     | length == 1' "$delivery_dir/export-report.json" >/dev/null ||
    fail "G: the stream lacks sensor_stop and no spool marker covers its last sequence $last"
  outcome="the stop record was dropped; a spool marker covers the last sequence $last"
elif grep -q '^FAIL the stop record reports' "$work/g-check.txt"; then
  outcome="the stop record was stored and reports the loss as of its production, less than the final count"
else
  outcome="the stop record was stored and reports the whole spool loss"
fi
pass "G: the stream is accounted for to its last sequence ($(jq -c '{last_sequence, spool_loss}' <<<"$facts")); $outcome"

echo "delivery-lib.test: PASS"
