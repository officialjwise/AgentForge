#!/usr/bin/env bash
# Tests of the capacity pilot's order and repetition rules (capacity-pilot-lib.sh) against the
# pre-registration (docs/evidence/phase-1d-p/pilot-preregistration.md section 3). Portable: bash
# 3.2 or later, nothing privileged, no lab; the step and the disk check are stand-ins.
# Run: bash native/forge-sensor/tests/lab/capacity-pilot.test.sh
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/capacity-pilot-lib.sh
. "$here/capacity-pilot-lib.sh"

work="$(mktemp -d "${TMPDIR:-/tmp}/capacity-pilot-test.XXXXXX")"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init capacity-pilot.test.sh 1 2 3 4 5 6
passed=0
failed=0
pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
  printf 'FAIL: %s\n' "$*" >&2
}
expect_eq() {
  if [[ "$2" == "$3" ]]; then pass; else fail "$1: got [$2], expected [$3]"; fi
}

# Stand-ins. The step logs each call to $work/calls and takes its result from $results: a space
# separated list consumed one per call (default valid). The disk check fails from call $disk_fail.
results=""
disk_calls=0
disk_fail=0
capacity_pilot_disk_ok() {
  disk_calls=$((disk_calls + 1))
  [[ "$disk_fail" -eq 0 || "$disk_calls" -lt "$disk_fail" ]]
}
capacity_pilot_step() {
  printf '%s %s %s\n' "$1" "$2" "$3" >>"$work/calls"
  local next="valid"
  if [[ -n "$results" ]]; then
    next="${results%% *}"
    if [[ "$results" == *" "* ]]; then results="${results#* }"; else results=""; fi
  fi
  [[ "$next" == none ]] && return 0
  # "invalid" is invalid for pacing alone; "invalid+<reasons>" for the reasons named, joined by +.
  if [[ "$next" == invalid ]]; then pilot_step_reasons=pacing; fi
  if [[ "$next" == invalid+* ]]; then
    pilot_step_reasons="$(tr '+' ' ' <<<"${next#invalid+}")"
    next=invalid
  fi
  pilot_step_result="$next"
}
reset() {
  : >"$work/calls"
  results="${1:-}"
  disk_calls=0
  disk_fail="${2:-0}"
}

ledger_begin 1
# 1. The pre-registered order for 1000,2500,6000 and five rounds.
expected="1 2500 I1
1 2500 I2
1 6000 I1
1 6000 I2
1 1000 I1
1 1000 I2
2 6000 I2
2 6000 I1
2 1000 I2
2 1000 I1
2 2500 I2
2 2500 I1
3 1000 I1
3 1000 I2
3 2500 I1
3 2500 I2
3 6000 I1
3 6000 I2
4 2500 I2
4 2500 I1
4 6000 I2
4 6000 I1
4 1000 I2
4 1000 I1
5 6000 I1
5 6000 I2
5 1000 I1
5 1000 I2
5 2500 I1
5 2500 I2"
expect_eq "pre-registered order" "$(capacity_pilot_plan 1000,2500,6000 5)" "$expected"
expect_eq "30 repetitions" "$(capacity_pilot_plan 1000,2500,6000 5 | wc -l | tr -d ' ')" 30
for cell in "1000 I1" "1000 I2" "2500 I1" "2500 I2" "6000 I1" "6000 I2"; do
  expect_eq "five of $cell" "$(capacity_pilot_plan 1000,2500,6000 5 | awk '{print $2" "$3}' | grep -cx "$cell")" 5
done
# Each point is first, middle and last in some round, and I1 leads in exactly three rounds.
for pos in 1 2 3; do
  expect_eq "every point at position $pos" \
    "$(capacity_pilot_plan 1000,2500,6000 5 | awk -v p="$pos" 'NR % 6 == (2 * p - 1) % 6 {print $2}' | sort -u | wc -l | tr -d ' ')" 3
done
expect_eq "I1 leads in odd rounds" "$(capacity_pilot_plan 1000,2500,6000 5 | awk 'NR % 2 == 1 && $3 == "I1" {print $1}' | sort -u | tr '\n' ' ')" "1 3 5 "
ledger_end 1

ledger_begin 2
# 2. Bad input is refused, never planned.
for bad in "" "1000,,2500" "0,2500" "1000,abc" "-1" "1000 2500"; do
  set +e
  out="$(capacity_pilot_plan "$bad" 5)"
  rc=$?
  set -e
  expect_eq "rates [$bad] refused" "$rc:$out" "2:"
done
for bad in 0 21 x -3 ""; do
  set +e
  capacity_pilot_plan 1000,2500,6000 "$bad" >/dev/null
  rc=$?
  set -e
  expect_eq "rounds [$bad] refused" "$rc" 2
done
reset
set +e
capacity_pilot_run 1000,2500,6000 5 x
rc=$?
set -e
expect_eq "max extra not a digit refused" "$rc:$pilot_status:$(wc -l <"$work/calls" | tr -d ' ')" "2:bad_input:0"
ledger_end 2

ledger_begin 3
# 3. All valid: 30 steps in plan order, no extras, each cell 5 of 5.
reset
capacity_pilot_run 1000,2500,6000 5 2
expect_eq "status complete" "$pilot_status" complete
expect_eq "steps called in plan order" "$(cat "$work/calls")" "$expected"
expect_eq "disk checked before every step" "$disk_calls" 30
cells="$(capacity_pilot_cells_json)"
expect_eq "six cells" "$(wc -l <<<"$cells" | tr -d ' ')" 6
expect_eq "every cell 5 valid" "$(jq -s -c 'map(.repetitions == 5 and .valid == 5 and .invalid == 0 and .generator_limited == false) | all' <<<"$cells")" true
# A step that reads its standard input gets the caller's, not the plan (the driver's terminal).
eval "$(declare -f capacity_pilot_step | sed '1s/capacity_pilot_step/original_step/')"
capacity_pilot_step() {
  local line=""
  read -r -t 2 line || line=nothing
  printf '%s\n' "$line" >>"$work/read"
  original_step "$@"
}
reset
: >"$work/read"
printf 'from the caller\n' >"$work/input"
capacity_pilot_run 1000 1 0 <"$work/input"
expect_eq "the step reads the caller's input" "$(head -n 1 "$work/read")" "from the caller"
expect_eq "no step reads the plan" "$(sed -n 2p "$work/read"):$(wc -l <"$work/calls" | tr -d ' ')" "nothing:2"
eval "$(declare -f original_step | sed '1s/original_step/capacity_pilot_step/')"
ledger_end 3

ledger_begin 4
# 4. Invalid repetitions are repeated at the end, at most max extra per cell, in cell order.
# The first call (2500 I1) is invalid: it is repeated once at the end.
results="invalid"
for _ in $(seq 2 30); do results="$results valid"; done
reset "$results"
capacity_pilot_run 1000,2500,6000 5 2
expect_eq "one invalid: one extra" "$(wc -l <"$work/calls" | tr -d ' ')" 31
expect_eq "the extra is the invalid cell" "$(tail -n 1 "$work/calls")" "extra 2500 I1"
expect_eq "cell 2500 I1 counts" "$(capacity_pilot_cells_json | jq -c 'select(.rate == 2500 and .configuration == "I1") | [.repetitions, .valid, .invalid, .generator_limited]')" "[6,5,1,false]"
# Three invalid in one cell: two extras (the cap), both invalid again: generator-limited.
results=""
while read -r _ rate config; do
  if [[ "$rate $config" == "6000 I2" ]]; then
    results="$results x"
  else
    results="$results valid"
  fi
done < <(capacity_pilot_plan 1000,2500,6000 5)
# Mark the first three 6000 I2 repetitions invalid, the other two valid, and both extras invalid.
seen=0
r2=""
for t in $results; do
  if [[ "$t" == x ]]; then
    seen=$((seen + 1))
    if [[ "$seen" -le 3 ]]; then r2="$r2 invalid"; else r2="$r2 valid"; fi
  else
    r2="$r2 $t"
  fi
done
reset "${r2# } invalid invalid"
capacity_pilot_run 1000,2500,6000 5 2
expect_eq "capped at two extras" "$(grep -c '^extra ' "$work/calls")" 2
expect_eq "extras are 6000 I2" "$(grep '^extra ' "$work/calls" | sort -u)" "extra 6000 I2"
expect_eq "6000 I2 generator-limited" "$(capacity_pilot_cells_json | jq -c 'select(.rate == 6000 and .configuration == "I2") | [.repetitions, .valid, .invalid, .generator_limited]')" "[7,2,5,true]"
expect_eq "other cells untouched" "$(capacity_pilot_cells_json | jq -s -c 'map(select(.rate != 6000 or .configuration != "I2")) | map(.repetitions == 5 and .valid == 5) | all')" true
# The generator-limited boundary is three invalid repetitions: exactly two is not, exactly three is.
# cell_results <rate> <config> <statuses...>: the plan's results with that cell's repetitions set
# in order to the statuses given (the rest valid), followed by nothing.
cell_results() {
  local want="$1 $2" out="" n=0 _r rate config
  shift 2
  local statuses=("$@")
  while read -r _r rate config; do
    if [[ "$rate $config" == "$want" ]]; then
      out="$out ${statuses[$n]}"
      n=$((n + 1))
    else
      out="$out valid"
    fi
  done < <(capacity_pilot_plan 1000,2500,6000 5)
  printf '%s\n' "${out# }"
}
reset "$(cell_results 1000 I1 invalid invalid valid valid valid) valid valid"
capacity_pilot_run 1000,2500,6000 5 2
expect_eq "exactly two invalid: not generator-limited" "$(capacity_pilot_cells_json | jq -c 'select(.rate == 1000 and .configuration == "I1") | [.repetitions, .valid, .invalid, .generator_limited]')" "[7,5,2,false]"
reset "$(cell_results 1000 I1 invalid invalid valid valid valid) invalid valid"
capacity_pilot_run 1000,2500,6000 5 2
expect_eq "exactly three invalid: generator-limited" "$(capacity_pilot_cells_json | jq -c 'select(.rate == 1000 and .configuration == "I1") | [.repetitions, .valid, .invalid, .generator_limited]')" "[7,4,3,true]"
# Generator-limited only when pacing is the only reason of every invalid repetition (rule 4).
gl='select(.rate == 1000 and .configuration == "I1") | [.invalid, .invalid_pacing_only, .generator_limited]'
for reasons in class_invalid clock_guard pacing_unknown pacing+class_invalid; do
  reset "$(cell_results 1000 I1 invalid "invalid+$reasons" valid valid valid) invalid valid"
  capacity_pilot_run 1000,2500,6000 5 2
  expect_eq "three invalid, one for $reasons: not generator-limited" "$(capacity_pilot_cells_json | jq -c "$gl")" "[3,2,false]"
done
# max extra 0: no extras.
reset "invalid"
capacity_pilot_run 1000,2500,6000 5 0
expect_eq "max extra 0: no extra" "$(grep -c '^extra ' "$work/calls" || true)" 0
ledger_end 4

ledger_begin 5
# 5. A failed repetition stops the series at once: nothing after it runs, nothing is rerun.
reset "valid valid valid failed"
set +e
capacity_pilot_run 1000,2500,6000 5 2
rc=$?
set -e
expect_eq "failed: status and return" "$rc:$pilot_status" "1:stopped_failed"
expect_eq "failed: four steps only" "$(wc -l <"$work/calls" | tr -d ' ')" 4
# A step that sets no result is treated as failed.
reset "valid none"
set +e
capacity_pilot_run 1000,2500,6000 5 2
rc=$?
set -e
expect_eq "no result: stops" "$rc:$pilot_status:$(wc -l <"$work/calls" | tr -d ' ')" "1:stopped_failed:2"
# A failed clock and pause guard counts the repetition as invalid and stops the series.
reset "valid valid clock_guard"
set +e
capacity_pilot_run 1000,2500,6000 5 2
rc=$?
set -e
expect_eq "clock guard: stops" "$rc:$pilot_status:$(wc -l <"$work/calls" | tr -d ' ')" "1:stopped_clock_guard:3"
expect_eq "clock guard: the repetition is invalid" "$(capacity_pilot_cells_json | jq -s -c 'map(.invalid) | add')" 1
# A guard that has no first snapshot: the repetition does not run.
capacity_pilot_clock_before() { [[ "$(wc -l <"$work/calls")" -lt 2 ]]; }
reset
set +e
capacity_pilot_run 1000,2500,6000 5 2
rc=$?
set -e
unset -f capacity_pilot_clock_before
expect_eq "no first snapshot: stops before the repetition" "$rc:$pilot_status:$(wc -l <"$work/calls" | tr -d ' ')" "1:stopped_clock_guard:2"
# A failure during the extras also stops.
reset "invalid $(for _ in $(seq 2 30); do printf 'valid '; done)failed"
set +e
capacity_pilot_run 1000,2500,6000 5 2
rc=$?
set -e
expect_eq "failed extra: stops" "$rc:$pilot_status:$(wc -l <"$work/calls" | tr -d ' ')" "1:stopped_failed:31"
ledger_end 5

ledger_begin 6
# 6. Disk: the check before a repetition stops the series before that repetition runs.
reset "" 8
set +e
capacity_pilot_run 1000,2500,6000 5 2
rc=$?
set -e
expect_eq "disk: status and return" "$rc:$pilot_status" "1:stopped_disk"
expect_eq "disk: seven steps ran" "$(wc -l <"$work/calls" | tr -d ' ')" 7
reset "" 1
set +e
capacity_pilot_run 1000,2500,6000 5 2
rc=$?
set -e
expect_eq "disk full at start: nothing runs" "$rc:$pilot_status:$(wc -l <"$work/calls" | tr -d ' ')" "1:stopped_disk:0"
ledger_end 6

printf 'capacity-pilot tests: %d passed, %d failed\n' "$passed" "$failed"
[[ "$failed" -eq 0 ]]
