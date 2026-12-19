#!/usr/bin/env bash
# Regression tests of the lab harness's verdict helpers that need no binaries (delivery-lib.sh):
# delivery_flag, delivery_check_spool_health and the fail-closed handling of a reconciliation that
# could not read its inputs or printed nothing (delivery_print_checks). Portable: bash (3.2 or
# later) and jq, nothing privileged, no lab. Run: bash native/forge-sensor/tests/lab/delivery-health.test.sh
#
# Covers DC-SEN-039, the a5898c1 defect: the smoke harness's flag() let the predicate's own output
# into the command substitution, so a jq -e predicate that held gave "true" and "1", which
# delivery_line reads as a failure. Both health lines of live run 5 (spool full) failed that way.
#
#   A. delivery_flag: a command that succeeds or fails, with and without standard output; jq
#      predicates that are true, false or null, produce nothing, or meet a parse, compile or
#      runtime error; standard error is kept. The a5898c1 form is reproduced to show the defect.
#   B. delivery_check_spool_health on synthetic health streams: exhaustion and recovery, exhaustion
#      without recovery, recovery without recorded exhaustion, a missing, empty or malformed
#      stream, and lines that lack or mistype a field the checks read.
#   C. The same on the preserved health stream of live run 5 and on mutated copies of it.
#   D. delivery_check: the preserved run 5 reconciliation passes; malformed inputs, and a checker
#      that prints nothing, fail with a FAIL line.
#
# Exit codes: 0 pass, 1 a check failed, 2 environment error.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../../../.." && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/delivery-lib.sh
. "$here/delivery-lib.sh"

command -v jq >/dev/null || {
  echo "jq not found" >&2
  exit 2
}

work="$(mktemp -d "${TMPDIR:-/tmp}/delivery-health-test.XXXXXX")"
# The scenario ledger judges at exit that every section ran once, in order, to its end, with no
# failed check: a run that stops early with status 0 cannot pass (scripts/testing/scenario-ledger.sh).
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init delivery-health.test.sh A B C D
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed
  printf 'FAIL: %s\n' "$*" >&2
}
# expect_eq NAME EXPECTED ACTUAL
expect_eq() {
  if [[ "$2" == "$3" ]]; then pass; else fail "$1: expected $(printf '%q' "$2"), got $(printf '%q' "$3")"; fi
}

# The flag of the tested commit a5898c1 (run-exec-exit-smoke.sh), kept here only to show the
# defect: it does not discard the command's standard output.
flag_a5898c1() { if "$@"; then echo 1; else echo 0; fi; }

ledger_begin A
# --- A. delivery_flag ---------------------------------------------------------------------------
expect_eq "A: success with output" 1 "$(delivery_flag printf 'some output\n')"
expect_eq "A: success without output" 1 "$(delivery_flag true)"
expect_eq "A: failure with output" 0 "$(delivery_flag sh -c 'echo some output; exit 1')"
expect_eq "A: failure without output" 0 "$(delivery_flag false)"
expect_eq "A: jq -e true" 1 "$(delivery_flag jq -e -n 'true')"
expect_eq "A: jq -e false" 0 "$(delivery_flag jq -e -n 'false')"
expect_eq "A: jq -e null" 0 "$(delivery_flag jq -e -n 'null')"
expect_eq "A: jq -e with no output (exit 4)" 0 "$(delivery_flag jq -e -n 'empty')"
printf '{"a":1}\n{"a":\n' >"$work/broken.ndjson"
expect_eq "A: jq parse error (exit 2)" 0 "$(delivery_flag jq -e -s 'true' "$work/broken.ndjson" 2>/dev/null)"
expect_eq "A: jq compile error (exit 3)" 0 "$(delivery_flag jq -e -n 'true and' 2>/dev/null)"
expect_eq "A: jq runtime error (exit 5)" 0 "$(delivery_flag jq -e -n 'null | .[]' 2>/dev/null)"
expect_eq "A: missing input file" 0 "$(delivery_flag jq -e -s 'true' "$work/absent.ndjson" 2>/dev/null)"
got="$(delivery_flag sh -c 'echo diagnosis >&2; exit 1' 2>"$work/stderr.txt")"
expect_eq "A: failure keeps its standard error (value)" 0 "$got"
expect_eq "A: failure keeps its standard error (text)" diagnosis "$(cat "$work/stderr.txt")"
# The a5898c1 form: a jq predicate that holds gives "true" then "1", and delivery_line fails.
expect_eq "A: a5898c1 flag with a true jq predicate" $'true\n1' "$(flag_a5898c1 jq -e -n 'true')"
if delivery_line "$(flag_a5898c1 jq -e -n 'true')" x y >/dev/null; then
  fail "A: delivery_line accepted \"true\" followed by \"1\""
else
  pass
fi
# delivery_line accepts exactly 1.
for value in 0 "" true " 1" "1 " $'1\n1' 01; do
  if delivery_line "$value" x y >/dev/null; then
    fail "A: delivery_line accepted $(printf '%q' "$value")"
  else
    pass
  fi
done
expect_eq "A: delivery_line with 1" "PASS x" "$(delivery_line 1 x y)"

ledger_end A

ledger_begin B
# --- B. delivery_check_spool_health on synthetic streams ----------------------------------------
# health LOSS REASONS: one health line with loss.spool LOSS and extended_degraded_reasons REASONS
# (a JSON array), in the shape the loader writes (schema 1.3, decimal strings).
health() {
  jq -cn --arg loss "$1" --argjson reasons "$2" \
    '{schema: "agentforge.sensor.health", schema_version: "1.3", state: "degraded",
      loss: {kernel: "0", staging: "0", pipeline: "0", spool: $loss, transport: "0"},
      spool: {records: "0", bytes_used: "0", bytes_limit: "32768"},
      extended_degraded_reasons: $reasons}'
}
# spool_lines FILE: delivery_check_spool_health on FILE, its lines and its status ("status N").
spool_lines() {
  local status=0
  delivery_check_spool_health "$1" 2>/dev/null || status=$?
  echo "status $status"
}
# expect_spool NAME FILE EXHAUSTION RECOVERY STATUS: EXHAUSTION and RECOVERY are PASS or FAIL.
expect_spool() {
  local out
  out="$(spool_lines "$2")"
  local first second
  first="$(sed -n 1p <<<"$out" | cut -d' ' -f1)"
  second="$(sed -n 2p <<<"$out" | cut -d' ' -f1)"
  expect_eq "$1: exhaustion line" "$3" "$first"
  expect_eq "$1: recovery line" "$4" "$second"
  expect_eq "$1: status" "status $5" "$(sed -n 3p <<<"$out")"
  expect_eq "$1: line count" 3 "$(wc -l <<<"$out" | tr -d ' ')"
}

ok='[]'
up='["receiver_unreachable"]'
full='["spool_full","spool_loss","receiver_unreachable"]'
lossy='["spool_loss"]'
{
  health 0 "$ok"
  health 0 "$up"
  health 1 "$full"
  health 3 "$full"
  health 5 '["spool_full","spool_loss"]'
  health 5 "$lossy"
  health 5 "$lossy"
} >"$work/valid.ndjson"
expect_spool "B: exhaustion and recovery" "$work/valid.ndjson" PASS PASS 0

{
  health 0 "$ok"
  health 0 "$up"
  health 1 "$full"
  health 3 "$full"
} >"$work/no-recovery.ndjson"
expect_spool "B: exhaustion without recovery" "$work/no-recovery.ndjson" PASS FAIL 1

{
  health 0 "$ok"
  health 0 "$up"
  health 5 "$lossy"
  health 5 "$lossy"
} >"$work/no-exhaustion.ndjson"
expect_spool "B: recovery without recorded exhaustion" "$work/no-exhaustion.ndjson" FAIL FAIL 1

{
  health 0 "$ok"
  health 0 '["spool_full","receiver_unreachable"]'
  health 0 "$ok"
} >"$work/full-no-loss.ndjson"
expect_spool "B: spool_full without a spool loss" "$work/full-no-loss.ndjson" FAIL PASS 1

health 5 "$full" >"$work/one-line.ndjson"
expect_spool "B: a single line cannot show recovery" "$work/one-line.ndjson" PASS FAIL 1

expect_spool "B: missing stream" "$work/absent.ndjson" FAIL FAIL 1
: >"$work/empty.ndjson"
expect_spool "B: empty stream" "$work/empty.ndjson" FAIL FAIL 1
{
  cat "$work/valid.ndjson"
  echo 'not json'
} >"$work/garbage-line.ndjson"
expect_spool "B: a line that is not JSON" "$work/garbage-line.ndjson" FAIL FAIL 1
{
  cat "$work/valid.ndjson"
  health 5 "$lossy" | cut -c1-40
} >"$work/torn-line.ndjson"
expect_spool "B: a torn last line" "$work/torn-line.ndjson" FAIL FAIL 1
{
  cat "$work/valid.ndjson"
  echo '[]'
} >"$work/array-line.ndjson"
expect_spool "B: a line that is not an object" "$work/array-line.ndjson" FAIL FAIL 1

# mutate NAME FILTER: valid.ndjson with FILTER applied to its third line (the first spool_full)
# and to nothing else.
mutate() {
  jq -c -s "to_entries | map(if .key == 2 then (.value | $2) else .value end) | .[]" \
    "$work/valid.ndjson" >"$work/$1.ndjson"
  local changed
  changed="$(diff "$work/valid.ndjson" "$work/$1.ndjson" | grep -c '^>' || true)"
  [[ "$changed" == 1 ]] || fail "B: mutation $1 changed $changed lines, not 1"
  [[ "$(diff "$work/valid.ndjson" "$work/$1.ndjson" | sed -n 1p)" == 3c3 ]] ||
    fail "B: mutation $1 did not change line 3 alone"
}
mutate missing-loss 'del(.loss)'
expect_spool "B: a line without loss" "$work/missing-loss.ndjson" FAIL FAIL 1
# The a5898c1 predicate read a missing loss as a loss (null != "0"); with its output discarded it
# accepts this stream, while the hardened check refuses it.
a5898c1_exhausted='any(.[]; .loss.spool != "0"
  and any(.extended_degraded_reasons[]?; . == "spool_full"))'
jq -c 'del(.loss)' "$work/one-line.ndjson" >"$work/only-full-without-loss.ndjson"
expect_eq "B: the a5898c1 predicate reads a missing loss as a loss" 1 \
  "$(delivery_flag jq -e -s "$a5898c1_exhausted" "$work/only-full-without-loss.ndjson")"
mutate missing-spool-loss 'del(.loss.spool)'
expect_spool "B: a line without loss.spool" "$work/missing-spool-loss.ndjson" FAIL FAIL 1
mutate null-spool-loss '.loss.spool = null'
expect_spool "B: loss.spool null" "$work/null-spool-loss.ndjson" FAIL FAIL 1
mutate number-spool-loss '.loss.spool = 1'
expect_spool "B: loss.spool a number" "$work/number-spool-loss.ndjson" FAIL FAIL 1
for bad in '' '-1' '01' '1.0' '1e3' ' 1'; do
  mutate bad-spool-loss ".loss.spool = \"$bad\""
  expect_spool "B: loss.spool \"$bad\"" "$work/bad-spool-loss.ndjson" FAIL FAIL 1
done
mutate missing-reasons 'del(.extended_degraded_reasons)'
expect_spool "B: a line without extended_degraded_reasons" "$work/missing-reasons.ndjson" FAIL FAIL 1
mutate null-reasons '.extended_degraded_reasons = null'
expect_spool "B: extended_degraded_reasons null" "$work/null-reasons.ndjson" FAIL FAIL 1
mutate string-reasons '.extended_degraded_reasons = "spool_full"'
expect_spool "B: extended_degraded_reasons a string" "$work/string-reasons.ndjson" FAIL FAIL 1
mutate number-reason '.extended_degraded_reasons += [1]'
expect_spool "B: a reason that is not a string" "$work/number-reason.ndjson" FAIL FAIL 1
mutate other-schema '.schema = "agentforge.sensor.lifecycle_event"'
expect_spool "B: a line of another schema" "$work/other-schema.ndjson" FAIL FAIL 1
mutate no-schema 'del(.schema)'
expect_spool "B: a line without schema" "$work/no-schema.ndjson" FAIL FAIL 1

ledger_end B

ledger_begin C
# --- C. The preserved health stream of live run 5 -----------------------------------------------
run5="$repo/docs/evidence/phase-1d/lab-runs/20261218T094947Z-smoke-spoolfull"
if [[ ! -s "$run5/health.ndjson" ]]; then
  fail "C: the preserved run 5 evidence is missing ($run5)"
else
  expect_spool "C: run 5 as preserved" "$run5/health.ndjson" PASS PASS 0
  # Its two original predicates hold: jq prints true and exits 0, which a5898c1's flag turned into
  # "true" and "1".
  expect_eq "C: run 5, the a5898c1 exhaustion predicate's own output" true \
    "$(jq -e -s "$a5898c1_exhausted" "$run5/health.ndjson")"
  expect_eq "C: run 5, the a5898c1 flag of the exhaustion predicate" $'true\n1' \
    "$(flag_a5898c1 jq -e -s "$a5898c1_exhausted" "$run5/health.ndjson")"
  jq -c '.extended_degraded_reasons -= ["spool_full"]' "$run5/health.ndjson" >"$work/run5-never-full.ndjson"
  expect_spool "C: run 5 without spool_full" "$work/run5-never-full.ndjson" FAIL FAIL 1
  jq -c '.loss.spool = "0"' "$run5/health.ndjson" >"$work/run5-no-loss.ndjson"
  expect_spool "C: run 5 without a spool loss" "$work/run5-no-loss.ndjson" FAIL PASS 1
  {
    cat "$run5/health.ndjson"
    tail -n 1 "$run5/health.ndjson" | jq -c '.extended_degraded_reasons += ["spool_full"]'
  } >"$work/run5-full-at-end.ndjson"
  expect_spool "C: run 5 still full at the last line" "$work/run5-full-at-end.ndjson" PASS FAIL 1
  head -n 17 "$run5/health.ndjson" >"$work/run5-cut-before-recovery.ndjson"
  expect_spool "C: run 5 cut before the recovery" "$work/run5-cut-before-recovery.ndjson" PASS FAIL 1
  jq -c 'del(.loss)' "$run5/health.ndjson" >"$work/run5-no-loss-object.ndjson"
  expect_spool "C: run 5 without its loss objects" "$work/run5-no-loss-object.ndjson" FAIL FAIL 1
  {
    head -n 16 "$run5/health.ndjson"
    sed -n 17p "$run5/health.ndjson" | cut -c1-100
    tail -n +18 "$run5/health.ndjson"
  } >"$work/run5-torn.ndjson"
  expect_spool "C: run 5 with a torn line" "$work/run5-torn.ndjson" FAIL FAIL 1
fi

ledger_end C

ledger_begin D
# --- D. delivery_check fails closed -------------------------------------------------------------
if [[ -s "$run5/summary.json" && -s "$run5/delivery/export-report.json" ]]; then
  delivery_dir="$work/d"
  mkdir -p "$delivery_dir"
  cp "$run5/delivery/export-report.json" "$delivery_dir/export-report.json"
  facts="$(delivery_facts "$run5/summary.json")"
  status=0
  out="$(delivery_check "$facts" "$run5/lifecycle.ndjson" 1 spool)" || status=$?
  expect_eq "D: run 5 reconciliation status" 0 "$status"
  expect_eq "D: run 5 reconciliation FAIL lines" 0 "$(grep -c '^FAIL' <<<"$out" || true)"
  if grep -q '^PASS' <<<"$out"; then pass; else fail "D: run 5 reconciliation printed no PASS"; fi
  # A malformed export report, a malformed lifecycle file and a missing one fail with a FAIL line.
  printf '{"format":' >"$delivery_dir/export-report.json"
  status=0
  out="$(delivery_check "$facts" "$run5/lifecycle.ndjson" 1 spool 2>/dev/null)" || status=$?
  expect_eq "D: malformed export report, status" 1 "$status"
  expect_eq "D: malformed export report, line" "FAIL the delivery inputs could not be read" "$out"
  cp "$run5/delivery/export-report.json" "$delivery_dir/export-report.json"
  { head -n 5 "$run5/lifecycle.ndjson"; echo '{"lifecycle_type":'; } >"$work/torn-lifecycle.ndjson"
  status=0
  out="$(delivery_check "$facts" "$work/torn-lifecycle.ndjson" 1 spool 2>/dev/null)" || status=$?
  expect_eq "D: malformed lifecycle file, status" 1 "$status"
  if grep -q '^FAIL' <<<"$out"; then pass; else fail "D: malformed lifecycle file printed no FAIL"; fi
  status=0
  out="$(delivery_check "$facts" "$work/absent.ndjson" 1 spool 2>/dev/null)" || status=$?
  expect_eq "D: missing lifecycle file, status" 1 "$status"
  if grep -q '^FAIL' <<<"$out"; then pass; else fail "D: missing lifecycle file printed no FAIL"; fi
  # A checker that exits 0 and prints nothing checked nothing.
  real_lib_dir=$delivery_lib_dir
  delivery_lib_dir="$work/silent"
  mkdir -p "$delivery_lib_dir"
  echo 'empty' >"$delivery_lib_dir/delivery-check.jq"
  status=0
  out="$(delivery_check "$facts" "$run5/lifecycle.ndjson" 1 spool)" || status=$?
  expect_eq "D: silent checker, status" 1 "$status"
  expect_eq "D: silent checker, line" "FAIL the checker printed no PASS line" "$out"
  delivery_lib_dir=$real_lib_dir
else
  fail "D: the preserved run 5 evidence is missing ($run5)"
fi
status=0
out="$(delivery_print_checks $'PASS a\nPASS b')" || status=$?
expect_eq "D: print_checks, all PASS" 0 "$status"
status=0
out="$(delivery_print_checks $'PASS a\nFAIL b: c')" || status=$?
expect_eq "D: print_checks, one FAIL" 1 "$status"
status=0
out="$(delivery_print_checks 'something else')" || status=$?
expect_eq "D: print_checks, no PASS line, status" 1 "$status"
expect_eq "D: print_checks, no PASS line, output" $'something else\nFAIL the checker printed no PASS line' "$out"

ledger_end D

printf 'delivery-health tests: %d passed, %d failed\n' "$passed" "$failed"
[[ "$failed" -eq 0 ]]
