#!/usr/bin/env bash
# Revalidation of a preserved Phase 1D live run with the corrected harness (DEC-1D-59; pre-merge
# validation plan, sections 2 and 3). It judges the run's preserved output files again with the
# checks of this commit: the lab check (forge_sensor_lab_check; for a restart run, its killed mode
# on the killed run, DC-SEN-043), the delivery reconciliation
# (delivery-check.jq), the check of a killed stream (delivery-check-crashed.jq), the scenario's
# own lines, and the session-end checks (delivery-sessions.jq). It reads only: nothing in RUN_DIR
# is written, moved or removed, and nothing is executed from it. Run it on a copy all the same
# (revalidate-preserved-runs.test.sh does), so that the originals cannot be touched.
#
#   revalidate-preserved-run.sh LAB_CHECK_BIN RUN_DIR PROFILE
#
# PROFILE is the scenario the run executed: smoke, signal, restart, receiver-outage, spool-full or
# file-net. RUN_DIR is the run's directory as the lab script wrote it (run-summary.txt, the
# summaries, the exported records, delivery/ with the receiver summaries and the export report).
#
# What the preserved files cannot show is not re-evaluated, and the output says so in NOTE lines:
# the export, the removal of the PKI and the stores, the receivers' clean stops and the detach
# checks are facts of the execution, recorded in the original delivery-check.txt and
# run-summary.txt. The run's privacy markers were never written to a file, so the lab check gets a
# fresh marker the run never saw: its marker line establishes nothing about the original run.
# Receiver r1's exit status in a receiver-outage run was not recorded in run-summary.txt by the
# runs preserved so far; the harness's own line in the original delivery-check.txt, written at
# execution time, is then the record of it ("... before its ACK (exit 86)").
#
# Prints a header, then PASS, FAIL and NOTE lines. Exit codes: 0 every check passed, 1 a check
# failed, 2 usage or input error.
set -euo pipefail

usage() {
  echo "usage: revalidate-preserved-run.sh LAB_CHECK_BIN RUN_DIR smoke|signal|restart|receiver-outage|spool-full|file-net" >&2
  exit 2
}
[[ $# -eq 3 ]] || usage
check_bin=$1
run_dir=$2
profile=$3
case "$profile" in
  smoke | signal | restart | receiver-outage | spool-full | file-net) ;;
  *) usage ;;
esac
command -v jq >/dev/null || {
  echo "revalidate-preserved-run: jq is required" >&2
  exit 2
}
[[ -x "$check_bin" ]] || {
  echo "revalidate-preserved-run: the lab check is not executable: $check_bin" >&2
  exit 2
}
[[ -d "$run_dir" && -r "$run_dir/run-summary.txt" && -d "$run_dir/delivery" ]] || {
  echo "revalidate-preserved-run: not a preserved delivery run: $run_dir" >&2
  exit 2
}
run_dir=$(cd -- "$run_dir" && pwd -P)

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/delivery-lib.sh
. "$here/delivery-lib.sh"
# The library's checks read DIR/export-report.json and the receivers' files in DIR: the run's own.
delivery_dir="$run_dir/delivery"

# summary_value KEY: the value of KEY= on run-summary.txt's line that starts with it ("" if none).
summary_value() {
  sed -n "s/^$1=\\([^ ]*\\).*/\\1/p" "$run_dir/run-summary.txt" | head -n 1
}
original_result=$(summary_value result)
loader_exit=$(summary_value loader_exit)
restarted_exit=$(summary_value restarted_loader_exit)
first_receiver_exit=$(summary_value first_receiver_exit)
mode=$(summary_value mode)

# The profile must be the scenario the run executed.
outage=$(sed -n 's/.*receiver_outage=\([01]\).*/\1/p' "$run_dir/run-summary.txt" | head -n 1)
spool_full=$(sed -n 's/.*spool_full=\([01]\).*/\1/p' "$run_dir/run-summary.txt" | head -n 1)
case "$profile" in
  smoke) expected_scenario="smoke 0 0" ;;
  signal) expected_scenario="signal 0 0" ;;
  restart) expected_scenario="restart 0 0" ;;
  receiver-outage) expected_scenario="smoke 1 0" ;;
  spool-full) expected_scenario="smoke 0 1" ;;
  file-net) expected_scenario="file-net  " ;;
esac
if [[ "$mode ${outage:-} ${spool_full:-}" != "$expected_scenario" ]]; then
  echo "revalidate-preserved-run: the run executed mode=$mode receiver_outage=${outage:-} spool_full=${spool_full:-}, not the profile $profile" >&2
  exit 2
fi

summary_of_last_run="$run_dir/summary.json"
[[ "$profile" == restart ]] && summary_of_last_run="$run_dir/summary-2.json"
[[ -s "$summary_of_last_run" ]] || {
  echo "revalidate-preserved-run: no summary of the run's last collector run" >&2
  exit 2
}
facts="$(delivery_facts "$summary_of_last_run")" || {
  echo "revalidate-preserved-run: the summary cannot be read" >&2
  exit 2
}
delivery_collector=$(jq -r '.collector_id // "unknown"' <<<"$facts")
final_receiver=r1
[[ "$profile" == receiver-outage || "$profile" == spool-full ]] && final_receiver=r2

echo "# revalidation of $(basename -- "$run_dir") (profile $profile) with the corrected harness"
echo "# original harness result: ${original_result:-not recorded}; the run's commit: $(summary_value commit)"
echo "# summary read as: $(jq -r '.summary' <<<"$facts")"

status=0
# section NAME: a line that separates the parts of the output.
section() { echo "## $1"; }

# --- The lab check -----------------------------------------------------------------------------
fresh_marker="af-revalidation-marker-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
# local_only_scan NAME: adds the run's loader log NAME to the files the lab check scans, when it is
# present. The Phase 1D loader logs are kept locally and in the lab, not in Git: .gitignore excludes
# *.log, and the retention inventory records the practice. In a clean checkout they are absent; a
# NOTE line says so, and the log is not scanned there. Only the callers below name a file, and only
# a loader log; every other input stays required. The scan uses a marker made for this revalidation,
# so it shows that the file is covered, not that the run's own markers were absent: that was judged
# when the run was made, against its own markers.
local_only_scan() {
  if [[ -e "$run_dir/$1" ]]; then
    check_args+=(--scan "$run_dir/$1")
  else
    echo "NOTE $1 is not in this checkout (a loader log, kept locally and in the lab, not in Git): not scanned here; its digest is in the run's SHA256SUMS.lab-originals"
  fi
}
if [[ "$profile" == restart ]]; then
  # The killed run wrote no summary, by design: the lab check's killed mode judges it from what the
  # receiver stored of its stream, its capability report and its last health report (DC-SEN-043).
  section "lab check, killed mode ($(basename -- "$check_bin") of this commit), on the killed run"
  killed_epoch=$(jq -r -L "$here" 'include "decimal"; .stream_epoch | dec_decrement // "unknown"' \
    <<<"$facts")
  check_args=(--mode killed --killed-epoch "$killed_epoch" --events "$run_dir/events.ndjson"
    --lifecycle "$run_dir/lifecycle.ndjson" --health "$run_dir/health.ndjson"
    --report "$run_dir/capability-report.json" --expect "$here/expectations/exec-exit.json"
    --manifest "$run_dir/workload.manifest" --control-manifest "$run_dir/control.manifest"
    --workload-id lab-exec-exit-restart --forbid "$fresh_marker" --scan "$run_dir/health-2.ndjson"
    --scan "$run_dir/summary-2.json" --scan "$run_dir/capability-report-2.json")
  local_only_scan loader.log
  local_only_scan loader-2.log
else
  section "lab check ($(basename -- "$check_bin") of this commit)"
  check_args=(--summary "$run_dir/summary.json" --events "$run_dir/events.ndjson"
    --health "$run_dir/health.ndjson" --forbid "$fresh_marker"
    --lifecycle "$run_dir/lifecycle.ndjson" --export-report "$run_dir/export-report.json")
  local_only_scan loader.log
  if [[ "$profile" == file-net ]]; then
    check_args+=(--mode file-net --report "$run_dir/capability-report.json"
      --expect "$here/expectations/file-net.json" --manifest "$run_dir/workload.manifest.json"
      --control-manifest "$run_dir/control.manifest.json"
      --raw-capture "$run_dir/raw-capture.ndjson" --workload-id lab-file-net)
  else
    check_args+=(--mode "$mode" --expect "$here/expectations/exec-exit.json"
      --scan "$run_dir/capability-report.json" --manifest "$run_dir/workload.manifest"
      --control-manifest "$run_dir/control.manifest" --workload-id "lab-exec-exit-$mode")
    [[ "$profile" == spool-full ]] && check_args+=(--expect-loss spool)
  fi
fi
for file in "$delivery_dir"/r*.out "$delivery_dir"/r*.err "$delivery_dir"/r*-summary.json; do
  [[ -e "$file" ]] && check_args+=(--scan "$file")
done
check_out=$("$check_bin" "${check_args[@]}" 2>&1) || status=1
printf '%s\n' "$check_out"
grep -q '^PASS' <<<"$check_out" || {
  echo "FAIL the lab check printed no PASS line"
  status=1
}
echo "NOTE the lab check's privacy-marker lines use a fresh marker that the run never saw: the run's own markers were not preserved, so the original check.txt holds the execution-time result"

# --- The delivery reconciliation ---------------------------------------------------------------
section "delivery checks"
expected_loss=none
[[ "$profile" == spool-full ]] && expected_loss=spool
delivery_check_receiver "$final_receiver" || status=1
delivery_check "$facts" "$run_dir/lifecycle.ndjson" 1 "$expected_loss" || status=1

if [[ "$profile" == restart ]]; then
  killed_epoch=$(jq -r -L "$here" 'include "decimal"; .stream_epoch | dec_decrement // "unknown"' \
    <<<"$facts")
  delivery_check_crashed "$(jq -r '.boot_id' <<<"$facts")" "$killed_epoch" \
    "$run_dir/lifecycle.ndjson" || status=1
  killed_events=$(jq -r --arg epoch "$killed_epoch" \
    '[.streams[] | select(.stream_epoch == $epoch) | .events] | add // 0' \
    "$delivery_dir/export-report.json")
  delivery_line "$(delivery_flag test "$killed_events" -ge 1)" \
    "the killed run delivered workload events before the kill ($killed_events)" "none stored" ||
    status=1
  delivery_line "$(delivery_flag test "$restarted_exit" = 0)" \
    "the restarted loader drained and exited 0" "exit ${restarted_exit:-not recorded}" || status=1
fi

if [[ "$profile" == receiver-outage ]]; then
  marker_state=absent
  [[ -e "$delivery_dir/r1.crashed" ]] && marker_state=present
  if [[ -z "$first_receiver_exit" ]]; then
    crash_line='PASS the receiver crashed after storing the first batch, before its ACK (exit 86)'
    if grep -qxF -- "$crash_line" "$run_dir/delivery-check.txt" 2>/dev/null; then
      first_receiver_exit=86
      echo "NOTE r1's exit status 86 is the harness's execution-time record in the original delivery-check.txt (run-summary.txt of this run does not record it)"
    fi
  fi
  settled=$(jq -r '(.sender.settled_by_coverage // 0) + (.sender.duplicates // 0)' <<<"$facts")
  delivery_line "$(delivery_flag test "$marker_state" = present -a "${first_receiver_exit:-none}" = 86)" \
    "the receiver crashed after storing the first batch, before its ACK (exit 86)" \
    "exit ${first_receiver_exit:-not recorded}, crash marker $marker_state" || status=1
  delivery_line "$(delivery_flag test "$settled" -ge 1)" \
    "the batch stored before the crash was settled by HELLO_ACK coverage or answered duplicate ($settled)" \
    "the sender settled nothing" || status=1
fi

if [[ "$profile" == spool-full ]]; then
  delivery_check_receiver r1 || status=1
  delivery_check_spool_health "$run_dir/health.ndjson" || status=1
fi

# --- The session-end checks --------------------------------------------------------------------
section "session-end checks"
session_receivers=r1
[[ "$profile" == receiver-outage || "$profile" == spool-full ]] && session_receivers="r1 r2"
if [[ "$profile" == restart ]]; then
  killed_facts=null
  [[ -s "$run_dir/summary.json" ]] && killed_facts="$(delivery_facts "$run_dir/summary.json")"
  runs="[$(delivery_run_entry loader true "$loader_exit" 137 "$killed_facts"),$(
    delivery_run_entry restarted false "$restarted_exit" 0 "$facts")]"
else
  runs="[$(delivery_run_entry loader false "$loader_exit" 0 "$facts")]"
fi
exits="{}"
[[ -n "$first_receiver_exit" ]] && exits="{\"r1\":$first_receiver_exit}"
delivery_check_sessions "$profile" "$session_receivers" "$runs" "$exits" || status=1

section "not re-evaluated"
echo "NOTE execution-time facts not re-evaluated from the preserved files: the export of the receiver's log, the removal of the development PKI and of the stores, the receivers' clean stops and the BPF detach checks; see the original delivery-check.txt and run-summary.txt"

if [[ $status -eq 0 ]]; then
  echo "# revalidation result: PASS"
else
  echo "# revalidation result: FAIL"
fi
exit "$status"
