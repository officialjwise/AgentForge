#!/usr/bin/env bash
# Tests of the pilot driver itself, run-pilot.sh, in a real pseudo-terminal: the whole plan, the
# clock requests, and the summary however the series ends. capacity-pilot.test.sh tests the order
# and repetition rules with stand-ins; it cannot see what the driver does with its terminal, which
# is how a driver that stopped at its first repetition passed every test (found 2026-12-29).
# The driver, its library and its jq programs are the real files, copied next to a stand-in for
# run-file-net.sh that refuses without a terminal exactly as the real one does
# (capacity-driver-fixtures.sh). Portable: bash 3.2 or later and python3; nothing privileged, no lab.
# Run: bash native/forge-sensor/tests/lab/capacity-driver.test.sh
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/capacity-driver-test.XXXXXX")"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init capacity-driver.test.sh 1 2 3 4 5 6 7
passed=0
failed=0
expect_eq() {
  if [[ "$2" == "$3" ]]; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    ledger_failed 1
    printf 'FAIL: %s: got [%s], expected [%s]\n' "$1" "$2" "$3" >&2
  fi
}

bash "$here/capacity-driver-fixtures.sh" "$work"
lab="$work/lab"
build="$work/build"

# drive <rules> <answers> <driver options...>: runs the driver in a pseudo-terminal in a new home;
# sets rc, dir (the pilot directory) and pilot (its pilot.json). kill_at, when set, hangs up there.
kill_at=""
run=0
drive() {
  local rules="$1" answers="$2"
  shift 2
  run=$((run + 1))
  local case_dir="$work/case-$run" extra=()
  mkdir -p "$case_dir/home"
  cp -R "$work/fixtures" "$case_dir/fixtures"
  printf '%s\n' "$rules" >"$case_dir/rules"
  printf '%s' "$answers" >"$case_dir/answers"
  : >"$case_dir/calls"
  [[ -z "$kill_at" ]] || extra=(--kill-at "$kill_at")
  set +e
  HOME="$case_dir/home" PATH="$work/bin:$PATH" SHIM_WORK="$case_dir" \
    python3 "$here/capacity-driver-pty.py" --log "$case_dir/log" --answers "$case_dir/answers" \
    ${extra[@]+"${extra[@]}"} -- bash "$lab/run-pilot.sh" --confirm-host "$(hostname)" --build-dir "$build" "$@" \
    >/dev/null 2>&1
  rc=$?
  set -e
  calls="$case_dir/calls"
  log="$case_dir/log"
  dir="$(find "$case_dir/home" -maxdepth 2 -name '*-capacity-pilot' | head -n 1)"
  pilot="$dir/pilot.json"
}
get() { jq -r "$1" "$pilot" 2>/dev/null || echo "no pilot.json"; }
short=(--purpose rehearsal --rates 1000 --rounds 1 --seconds 10 --clock-timeout-s 1)

ledger_begin 1
# 1. All 30 repetitions of the pre-registered plan, in order, in the driver's own terminal.
drive "" "" --purpose pilot
expect_eq "whole plan: exit" "$rc" 0
expect_eq "whole plan: status" "$(get .status)" complete
expect_eq "whole plan: order as planned" "$(cat "$calls")" \
  "$(bash "$lab/run-pilot.sh" --plan | cut -d ' ' -f 2-)"
expect_eq "whole plan: 30 rows, all valid" "$(get '[(.rows | length), (.rows | map(select(.result == "valid")) | length)] | @csv')" "30,30"
expect_eq "whole plan: numbered 1 to 30" "$(get '[.rows[].number] == [range(1; 31)]')" true
expect_eq "whole plan: purpose in the header and in every row" "$(get '[.purpose, (.rows | map(.purpose) | unique[])] | @csv')" '"pilot","pilot"'
expect_eq "whole plan: free space before every repetition" "$(get '[.rows[].free_bytes_before] | unique | @csv')" 12884901888
expect_eq "whole plan: a clock verdict for each run directory" \
  "$(get '[.rows[] | .clock_guard.verdict == "pass" and .clock_guard.after.run_dir == .run_dir and .clock_guard.after.number == .number and .clock_guard.before.phase == "before"] | [all, length] | @csv')" "true,30"
expect_eq "whole plan: programs by digest, unchanged" "$(get '[.programs_unchanged, (.programs_start | length), (.programs_start == .programs_end)] | @csv')" "true,6,true"
expect_eq "whole plan: 30 starts, none unfinished" "$(wc -l <"$dir/starts.ndjson" | tr -d ' '):$(get .unfinished)" 30:null
host="$dir/host-lab.ndjson"
expect_eq "whole plan: the lab is sampled from before the first repetition to after the last" \
  "$(jq -s --slurpfile pilot "$pilot" --slurpfile starts "$dir/starts.ndjson" 'length >= 2 and
    (.[0].utc[0:19] <= $starts[0].started_utc[0:19]) and (.[-1].utc[0:19] >= $starts[-1].started_utc[0:19]) and
    all(.[]; .host == "lab" and (.monotonic_ns | test("^[0-9]+$")) and (.pressure | keys == ["cpu", "io", "memory"]))' "$host")" true
if [[ "$(uname -s)" == Linux ]]; then
  expect_eq "whole plan: raw CPU counters" "$(jq -s 'all(.[]; .cpu | test("^cpu +[0-9]+( [0-9]+){7,}$"))' "$host")" true
fi
expect_eq "whole plan: no complaint of the sampler" "$(cat "$dir/sampler.err")" ""
expect_eq "whole plan: no invalid reason" "$(get '[.rows[].invalid_reasons[]] | length')" 0
ledger_end 1

ledger_begin 2
# 2. A repetition that fails: the series stops and its summary is written.
drive "2 fail" "" "${short[@]}"
expect_eq "failed step: exit" "$rc" 1
expect_eq "failed step: status" "$(get .status)" stopped_failed
expect_eq "failed step: reason" "$(get .stop_reason)" "repetition 2: the step ended with exit 1"
expect_eq "failed step: rows" "$(get '[.rows[] | .result, .step_exit] | @csv')" '"valid",0,"failed",1'
expect_eq "failed step: row says why" "$(get '.rows[1].invalid_reasons | @csv')" '"step_failed"'
drive "2 broken" "" "${short[@]}"
expect_eq "unreadable record: exit, status" "$rc:$(get .status)" "1:stopped_failed"
expect_eq "unreadable record: reason" "$(get .stop_reason)" "repetition 2: the step's record is not readable"
expect_eq "unreadable record: the repetition has its row" \
  "$(get '.rows[1] | [.number, .rate, .configuration, .result, .step_exit, .invalid_reasons[]] | @csv')" \
  '2,1000,"I2","failed",0,"record_unreadable"'
drive "1 replace" "" "${short[@]}"
expect_eq "a program replaced during the series is seen" "$(get '[.programs_unchanged, .status] | @csv')" 'false,"complete"'
echo linux/af_lab_workload >"$build/native/forge-sensor/linux/af_lab_workload"
drive "1 nosampler" "" "${short[@]}"
expect_eq "a host sampler that was killed is started again, once" \
  "$(get .status):$(grep -c 'starting it again' "$log")" complete:1
expect_eq "a host sampler that was killed: samples up to the end" \
  "$(jq -s --slurpfile starts "$dir/starts.ndjson" '.[-1].utc[0:19] >= $starts[-1].started_utc[0:19]' "$dir/host-lab.ndjson")" true
ledger_end 2

ledger_begin 3
# 3. Low disk after a repetition has run: status, value and limit are in the summary.
SHIM_DISK_LOW=2 drive "" "" "${short[@]}"
expect_eq "disk: exit, status, rows" "$rc:$(get .status):$(get '.rows | length')" "1:stopped_disk:1"
expect_eq "disk: reason" "$(get .stop_reason)" "free space 1000 bytes is below 2147483648"
expect_eq "disk: limit recorded" "$(get .min_free_bytes)" 2147483648
ledger_end 3

ledger_begin 4
# 4. The clock and pause guard.
drive "" "1 after fail
" "${short[@]}"
expect_eq "guard fails: exit, status, rows" "$rc:$(get .status):$(get '.rows | length')" "1:stopped_clock_guard:1"
expect_eq "guard fails: the repetition is invalid" "$(get '.rows[0] | [.result, .clock_guard.verdict, .invalid_reasons[]] | @csv')" '"invalid","fail","clock_guard"'
for what in silent wrong otherdir; do
  drive "" "2 after $what
" "${short[@]}"
  expect_eq "$what answer: exit, status, rows" "$rc:$(get .status):$(get '.rows | length')" "1:stopped_clock_guard:2"
  expect_eq "$what answer: verdict" "$(get '.rows[1].clock_guard.verdict')" no_answer
  expect_eq "$what answer: asked twice" "$(grep -c 'request number=2 phase=after' "$log")" 2
done
drive "" "2 before silent
" "${short[@]}"
expect_eq "no first snapshot: the repetition does not run" "$rc:$(get .status):$(wc -l <"$calls" | tr -d ' ')" "1:stopped_clock_guard:1"
drive "" "1 before fail
" "${short[@]}"
expect_eq "first snapshot failed: nothing runs, a summary is written" "$rc:$(get .status):$(get '.rows | length')" "1:stopped_clock_guard:0"
drive "" "1 after second
" "${short[@]}"
expect_eq "answer to the second request: the series goes on" "$rc:$(get .status):$(get '.rows | length')" "0:complete:2"
ledger_end 4

ledger_begin 5
# 5. Why a repetition is invalid. Calls: 1 I1, 2 I2, then the extras in the order of the cells.
drive "1 pacing
3 pacing" "" "${short[@]}"
expect_eq "pacing alone, twice: not generator-limited" "$(get '.cells[0] | [.invalid, .invalid_pacing_only, .generator_limited] | @csv')" "2,2,false"
# Three rounds: I1 is call 1, 4 and 5; its two extras are calls 7 and 8.
drive "1 pacing
4 pacing
5 pacing" "" --purpose rehearsal --rates 1000 --rounds 3 --seconds 10 --clock-timeout-s 1
expect_eq "pacing alone, three times: generator-limited" "$(get '.cells[0] | [.configuration, .invalid, .invalid_pacing_only, .generator_limited] | @csv')" '"I1",3,3,true'
expect_eq "reasons per row" "$(get '[.rows[] | select(.result == "invalid") | .invalid_reasons | join("+")] | @csv')" '"pacing","pacing","pacing"'
expect_eq "at most two extras" "$(get '[.rows[] | select(.round == "extra")] | length')" 2
drive "1 class
2 nocounts" "" "${short[@]}"
expect_eq "class and missing counts are named, not pacing" "$(get '[.rows[] | select(.result == "invalid") | .invalid_reasons | join("+")] | @csv')" '"class_invalid","pacing_unknown"'
expect_eq "each is repeated once" "$(get '[.rows[] | .round] | @csv')" '"1","1","extra","extra"'
named() { get '[.rows[] | select(.result == "invalid") | .invalid_reasons | join("+")] | @csv'; }
drive "1 control
2 latency" "" "${short[@]}"
expect_eq "a slow control and missing delivery times are named" "$(named)" '"control_incomplete","latency_incomplete"'
expect_eq "a slow control does not stop the series" "$rc:$(get .status)" 0:complete
drive "1 measures
2 old" "" "${short[@]}"
expect_eq "missing measures are named; a record without the members is incomplete" "$(named)" \
  '"measures_incomplete","latency_incomplete+control_incomplete+measures_incomplete"'
for what in rate seconds ring config; do
  drive "2 $what" "" "${short[@]}"
  expect_eq "a record of another $what: invalid, named" \
    "$(get '.rows[1] | [.rate, .configuration, .result, (.invalid_reasons | index("record_mismatch") != null)] | @csv')" \
    '1000,"I2","invalid",true'
  expect_eq "a record of another $what: not counted as valid, nor as pacing" \
    "$(get '.cells[1] | [.configuration, .valid, .invalid, .invalid_pacing_only] | @csv')" '"I2",1,1,0'
done
drive "1 class
2 nocounts" "" "${short[@]}"
expect_eq "neither counts as pacing" "$(get '[.cells[].invalid_pacing_only] | add')" 0
ledger_end 5

ledger_begin 6
# 6. The connection is lost during the series: the summary says interrupted, the rows are kept.
kill_at="[harness] hanging in 2"
drive "2 hang" "" "${short[@]}"
kill_at=""
expect_eq "hang-up: status" "$(get .status)" interrupted
expect_eq "hang-up: reason" "$(get .stop_reason)" "signal HUP"
expect_eq "hang-up: the finished repetition is kept" "$(get '[.rows[] | .number, .result] | @csv')" '1,"valid"'
expect_eq "hang-up: the repetition cut off is named" \
  "$(get '.unfinished | [.number, .round, .rate, .configuration] | @csv')" '2,"1",1000,"I2"'
expect_eq "hang-up: when it started" "$(get '.unfinished.started_utc | test("^20[0-9-]{8}T[0-9:]{8}Z$")')" true
expect_eq "hang-up: the sampler wrote its last sample and ended" \
  "$(jq -s 'length >= 2' "$dir/host-lab.ndjson"):$(pgrep -f "$dir" || echo none)" "true:none"
expect_eq "hang-up: header and rows are files of their own" \
  "$(jq -r .purpose "$dir/series.json"):$([[ -f "$dir/rows.ndjson" ]] && echo rows)" "rehearsal:rows"
ledger_end 6

ledger_begin 7
# 7. Refusals: no purpose, other values or an unclean checkout for the pilot, a missing program.
drive "" ""
expect_eq "no purpose: refused" "$rc:$(wc -l <"$calls" | tr -d ' '):$(grep -c 'purpose is pilot or rehearsal' "$log")" "2:0:1"
for change in "--rates 1000,2500" "--rounds 4" "--seconds 59" "--ring-bytes 262144" "--max-extra 1" \
  "--pacing-tolerance-ppm 2000" "--min-free-bytes 1" "--clock-timeout-s 5"; do
  # shellcheck disable=SC2086 # an option and its value
  drive "" "" --purpose pilot $change
  expect_eq "pilot with $change: refused" "$rc:$(wc -l <"$calls" | tr -d ' '):$(grep -c 'pre-registered values only' "$log")" "2:0:1"
done
SHIM_DIRTY=1 drive "" "" --purpose pilot
expect_eq "pilot from an unclean checkout: refused" "$rc:$(grep -c 'clean checkout' "$log")" "2:1"
rm "$build/native/forge-sensor/linux/af_lab_workload"
drive "" "" "${short[@]}"
expect_eq "a missing program: refused" "$rc:$(grep -c 'a program is missing' "$log")" "2:1"
ledger_end 7

printf 'capacity-driver tests: %d passed, %d failed\n' "$passed" "$failed"
[[ "$failed" -eq 0 ]]
