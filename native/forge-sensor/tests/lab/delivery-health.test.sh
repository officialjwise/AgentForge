#!/usr/bin/env bash
# Regression tests of the lab harness's verdict helpers that need no binaries (delivery-lib.sh):
# delivery_flag, delivery_check_spool_health and the fail-closed handling of a reconciliation that
# could not read its inputs or printed nothing (delivery_print_checks). Portable: bash (3.2 or
# later), jq and python3, nothing privileged, no lab. Registered twice as a CTest test:
#
#   delivery-health.test.sh
#     forge_sensor_lab_delivery_health_test, public: scenarios C, D and E read synthetic files that
#     synthetic-run.py generates at test time (a spool-full health stream of the shape of live
#     run 5, and a synthetic smoke run), labeled as fixtures and never kept.
#   delivery-health.test.sh --preserved-run5
#     forge_sensor_lab_delivery_health_run5_test, private: scenarios C and D read the preserved
#     live run 5 from AGENTFORGE_PRIVATE_EVIDENCE (DEC-1D-78, option A: its raw records are not in
#     the public repository), after and before a strict check of every file against its
#     SHA256SUMS.lab-originals, the local-only loader log included. When the variable is not set
#     it prints "SKIPPED: private evidence not available (...)" and exits 77 before any scenario
#     begins (CTest: Skipped); with AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1 it fails instead.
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
#   C. The same on a spool-full health stream (synthetic, or the preserved stream of live run 5)
#      and on mutated copies of it.
#   D. delivery_check: the reconciliation of a run passes (the synthetic smoke run, with no loss
#      expected; or the preserved run 5, with the spool's loss expected); malformed inputs, and a
#      checker that prints nothing, fail with a FAIL line.
#   E. delivery_check with the "measured" expectation of a capacity step, on a fresh synthetic
#      smoke run in both modes: a spool loss and a queue drop, each with its marker, pass with
#      MEASURED lines; a gap without a marker, an open receiver range, transport loss, a spool not
#      drained, records pending, and a stop record that disagrees with the collector fail; the
#      same queue drop fails under "none"; delivery_expectation chooses by mode.
#
# Exit codes: 0 pass, 1 a check failed, 2 environment error, 77 skipped (--preserved-run5 only,
# private evidence not configured).
set -euo pipefail

mode=public
if [[ $# -eq 1 && $1 == --preserved-run5 ]]; then
  mode=private
elif [[ $# -ne 0 ]]; then
  echo "usage: delivery-health.test.sh [--preserved-run5]" >&2
  exit 2
fi
run5_name=20261218T094947Z-smoke-spoolfull
if [[ $mode == private ]]; then
  private_evidence=${AGENTFORGE_PRIVATE_EVIDENCE:-}
  if [[ -z $private_evidence ]]; then
    if [[ ${AGENTFORGE_REQUIRE_LOCAL_EVIDENCE:-0} == 1 ]]; then
      echo "delivery-health.test: FAIL: AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1, but AGENTFORGE_PRIVATE_EVIDENCE is not set" >&2
      exit 1
    fi
    echo "SKIPPED: private evidence not available (AGENTFORGE_PRIVATE_EVIDENCE is not set; live run 5 is private, DEC-1D-78)"
    exit 77
  fi
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/delivery-lib.sh
. "$here/delivery-lib.sh"

command -v jq >/dev/null || {
  echo "jq not found" >&2
  exit 2
}
command -v python3 >/dev/null || {
  echo "python3 not found" >&2
  exit 2
}
if command -v sha256sum >/dev/null; then
  sha_check() { sha256sum -c --quiet "$@"; }
else
  sha_check() { shasum -a 256 -c --quiet "$@"; }
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/delivery-health-test.XXXXXX")"
# The scenario ledger judges at exit that every section ran once, in order, to its end, with no
# failed check: a run that stops early with status 0 cannot pass (scripts/testing/scenario-ledger.sh).
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init delivery-health.test.sh A B C D E
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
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
# --- C. A spool-full health stream ---------------------------------------------------------------
# run5_verified WHEN: every file of the preserved run 5 is present and matches its
# SHA256SUMS.lab-originals, its loader log included (private mode only).
run5_verified() {
  local manifest="$private_evidence/$run5_name.SHA256SUMS.lab-originals" line logs=0
  [[ -d $run5 && -r $manifest ]] || return 1
  while IFS= read -r line; do
    [[ $line =~ ^[0-9a-f]{64}\ \ (\./[^[:space:]]+)$ ]] || return 1
    [[ -f "$run5/${BASH_REMATCH[1]}" ]] || return 1
    [[ ${BASH_REMATCH[1]} == ./loader.log ]] && logs=$((logs + 1))
  done <"$manifest"
  [[ $logs -eq 1 ]] || return 1
  (cd -- "$run5" && sha_check "$manifest") >/dev/null 2>&1
}
if [[ $mode == private ]]; then
  run5="$private_evidence/$run5_name"
  subject="run 5"
  if run5_verified; then
    pass
  else
    fail "C: the preserved run 5 in AGENTFORGE_PRIVATE_EVIDENCE is missing, incomplete or altered ($run5)"
  fi
else
  # A synthetic stream of the same shape: spool_full on lines 16 to 18, the receiver back on 18.
  run5="$work/synthetic-spoolfull"
  subject="synthetic spool-full stream"
  mkdir -p -- "$run5"
  python3 -I "$here/synthetic-run.py" spool-full-health "$run5/health.ndjson" ||
    fail "C: synthetic-run.py could not generate the spool-full health stream"
fi
if [[ ! -s "$run5/health.ndjson" ]]; then
  fail "C: the health stream is missing ($run5)"
else
  expect_spool "C: $subject as given" "$run5/health.ndjson" PASS PASS 0
  # Its two original predicates hold: jq prints true and exits 0, which a5898c1's flag turned into
  # "true" and "1".
  expect_eq "C: $subject, the a5898c1 exhaustion predicate's own output" true \
    "$(jq -e -s "$a5898c1_exhausted" "$run5/health.ndjson")"
  expect_eq "C: $subject, the a5898c1 flag of the exhaustion predicate" $'true\n1' \
    "$(flag_a5898c1 jq -e -s "$a5898c1_exhausted" "$run5/health.ndjson")"
  jq -c '.extended_degraded_reasons -= ["spool_full"]' "$run5/health.ndjson" >"$work/run5-never-full.ndjson"
  expect_spool "C: $subject without spool_full" "$work/run5-never-full.ndjson" FAIL FAIL 1
  jq -c '.loss.spool = "0"' "$run5/health.ndjson" >"$work/run5-no-loss.ndjson"
  expect_spool "C: $subject without a spool loss" "$work/run5-no-loss.ndjson" FAIL PASS 1
  {
    cat "$run5/health.ndjson"
    tail -n 1 "$run5/health.ndjson" | jq -c '.extended_degraded_reasons += ["spool_full"]'
  } >"$work/run5-full-at-end.ndjson"
  expect_spool "C: $subject still full at the last line" "$work/run5-full-at-end.ndjson" PASS FAIL 1
  head -n 17 "$run5/health.ndjson" >"$work/run5-cut-before-recovery.ndjson"
  expect_spool "C: $subject cut before the recovery" "$work/run5-cut-before-recovery.ndjson" PASS FAIL 1
  jq -c 'del(.loss)' "$run5/health.ndjson" >"$work/run5-no-loss-object.ndjson"
  expect_spool "C: $subject without its loss objects" "$work/run5-no-loss-object.ndjson" FAIL FAIL 1
  {
    head -n 16 "$run5/health.ndjson"
    sed -n 17p "$run5/health.ndjson" | cut -c1-100
    tail -n +18 "$run5/health.ndjson"
  } >"$work/run5-torn.ndjson"
  expect_spool "C: $subject with a torn line" "$work/run5-torn.ndjson" FAIL FAIL 1
fi

ledger_end C

ledger_begin D
# --- D. delivery_check fails closed -------------------------------------------------------------
if [[ $mode == private ]]; then
  run=$run5
  expected_loss=spool
else
  # The synthetic smoke run: one stream, no loss.
  run="$work/synthetic-smoke"
  expected_loss=none
  subject="synthetic smoke run"
  python3 -I "$here/synthetic-run.py" smoke "$run" ||
    fail "D: synthetic-run.py could not generate the smoke run"
fi
if [[ -s "$run/summary.json" && -s "$run/delivery/export-report.json" ]]; then
  delivery_dir="$work/d"
  mkdir -p "$delivery_dir"
  cp "$run/delivery/export-report.json" "$delivery_dir/export-report.json"
  facts="$(delivery_facts "$run/summary.json")"
  status=0
  out="$(delivery_check "$facts" "$run/lifecycle.ndjson" 1 "$expected_loss")" || status=$?
  expect_eq "D: $subject reconciliation status" 0 "$status"
  expect_eq "D: $subject reconciliation FAIL lines" 0 "$(grep -c '^FAIL' <<<"$out" || true)"
  if grep -q '^PASS' <<<"$out"; then pass; else fail "D: $subject reconciliation printed no PASS"; fi
  # A malformed export report, a malformed lifecycle file and a missing one fail with a FAIL line.
  printf '{"format":' >"$delivery_dir/export-report.json"
  status=0
  out="$(delivery_check "$facts" "$run/lifecycle.ndjson" 1 "$expected_loss" 2>/dev/null)" || status=$?
  expect_eq "D: malformed export report, status" 1 "$status"
  expect_eq "D: malformed export report, line" "FAIL the delivery inputs could not be read" "$out"
  cp "$run/delivery/export-report.json" "$delivery_dir/export-report.json"
  { head -n 5 "$run/lifecycle.ndjson"; echo '{"lifecycle_type":'; } >"$work/torn-lifecycle.ndjson"
  status=0
  out="$(delivery_check "$facts" "$work/torn-lifecycle.ndjson" 1 "$expected_loss" 2>/dev/null)" || status=$?
  expect_eq "D: malformed lifecycle file, status" 1 "$status"
  if grep -q '^FAIL' <<<"$out"; then pass; else fail "D: malformed lifecycle file printed no FAIL"; fi
  status=0
  out="$(delivery_check "$facts" "$work/absent.ndjson" 1 "$expected_loss" 2>/dev/null)" || status=$?
  expect_eq "D: missing lifecycle file, status" 1 "$status"
  if grep -q '^FAIL' <<<"$out"; then pass; else fail "D: missing lifecycle file printed no FAIL"; fi
  # A checker that exits 0 and prints nothing checked nothing.
  real_lib_dir=$delivery_lib_dir
  delivery_lib_dir="$work/silent"
  mkdir -p "$delivery_lib_dir"
  echo 'empty' >"$delivery_lib_dir/delivery-check.jq"
  status=0
  out="$(delivery_check "$facts" "$run/lifecycle.ndjson" 1 "$expected_loss")" || status=$?
  expect_eq "D: silent checker, status" 1 "$status"
  expect_eq "D: silent checker, line" "FAIL the checker printed no PASS line" "$out"
  delivery_lib_dir=$real_lib_dir
else
  fail "D: the run is missing ($run)"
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
if [[ $mode == private ]]; then
  if run5_verified; then
    pass
  else
    fail "D: the preserved run 5 no longer matches its SHA256SUMS.lab-originals after the test"
  fi
fi

ledger_end D

ledger_begin E
# --- E. Capacity steps: a counted and marked loss is a result, not a failure ---------------------
# (correction of 2026-12-25, before any pilot repetition). Built from a fresh synthetic smoke run
# (17 events, 4 lifecycle records, last sequence 21) in both modes.
expect_eq "E: capacity mode measures loss" measured "$(delivery_expectation file-net-capacity)"
expect_eq "E: file-net mode expects none" none "$(delivery_expectation file-net)"
expect_eq "E: timing mode expects none" none "$(delivery_expectation file-net-timing)"
expect_eq "E: no mode expects none" none "$(delivery_expectation)"
cap="$work/capacity-smoke"
if python3 -I "$here/synthetic-run.py" smoke "$cap" && [[ -s "$cap/summary.json" ]]; then
  delivery_dir="$work/e"
  mkdir -p "$delivery_dir"
  cap_facts="$(delivery_facts "$cap/summary.json")"
  # measured_case NAME EXPECT STATUS FACTS_FILTER EXPORT_FILTER STOP_LOSS_FILTER [line that must appear]
  measured_case() {
    local name=$1 expect=$2 want=$3 facts out status=0
    facts="$(jq -c "$4" <<<"$cap_facts")"
    jq "$5" "$cap/delivery/export-report.json" >"$delivery_dir/export-report.json"
    jq -c "if .lifecycle_type == \"sensor_stop\" then .loss |= ($6) else . end" \
      "$cap/lifecycle.ndjson" >"$work/e-lifecycle.ndjson"
    out="$(delivery_check "$facts" "$work/e-lifecycle.ndjson" 1 "$expect")" || status=$?
    expect_eq "E: $name, status" "$want" "$status"
    if [[ -n "${7-}" ]]; then
      if grep -qF -- "$7" <<<"$out"; then pass; else fail "E: $name: no line with '$7' in: $out"; fi
    fi
  }
  spool3='.spool_loss = "3"'
  marked3='.streams[0].events = 14 | .streams[0].loss_marked_sequences = 3'
  measured_case "no loss" measured 0 . . . "PASS no loss was marked in the stream"
  cp "$cap/delivery/export-report.json" "$delivery_dir/export-report.json"
  out="$(delivery_check "$cap_facts" "$cap/lifecycle.ndjson" 1 measured)" || true
  expect_eq "E: no loss prints no MEASURED line" 0 "$(grep -c '^MEASURED' <<<"$out" || true)"
  expect_eq "E: no loss prints only PASS lines" "$(grep -c . <<<"$out")" "$(grep -c '^PASS' <<<"$out")"
  measured_case "spool loss with its marker" measured 0 "$spool3" "$marked3" '.spool = "3"' \
    "MEASURED the collector reports a spool loss: 3"
  measured_case "spool loss, marked in the stream" measured 0 "$spool3" "$marked3" '.spool = "3"' \
    "MEASURED loss marked in the stream: [3]"
  measured_case "spool loss, in the stop record" measured 0 "$spool3" "$marked3" '.spool = "3"' \
    'MEASURED the stop record reports loss: {"spool":"3"}'
  measured_case "queue drop with its marker" measured 0 . \
    '.streams[0].events = 15 | .streams[0].loss_marked_sequences = 2' '.pipeline = "2"' \
    'MEASURED the stop record reports loss: {"pipeline":"2"}'
  measured_case "queue drop with its marker, outside a capacity step" none 1 . \
    '.streams[0].events = 15 | .streams[0].loss_marked_sequences = 2' '.pipeline = "2"' \
    "FAIL no loss was marked in the stream"
  measured_case "a gap without a marker" measured 1 . '.streams[0].events = 15' . \
    "FAIL every sequence number is accounted for once"
  measured_case "a receiver range open" measured 1 . \
    '.stream_state.streams[0].ranges = [{"first":"19","last":"21"}]' . \
    "FAIL the receiver holds the stream contiguous"
  measured_case "transport loss" measured 1 '.transport_loss = "1"' . '.transport = "1"' \
    "FAIL the collector reports no transport loss"
  measured_case "transport loss in the stop record only" measured 1 . . '.transport = "1"' \
    "FAIL the stop record reports the collector's spool loss"
  measured_case "spool not drained" measured 1 '.drained = false' . . \
    "FAIL the collector drained its spool"
  measured_case "records pending in the sender" measured 1 '.sender.pending_records = 1' . . \
    "FAIL the collector drained its spool"
  measured_case "stop record's spool loss differs from the collector's" measured 1 "$spool3" "$marked3" \
    '.spool = "2"' "FAIL the stop record reports the collector's spool loss"
  measured_case "spool loss not a decimal string" measured 1 '.spool_loss = "3x"' . . \
    "FAIL the collector reports no transport loss"
  measured_case "stop record without its loss member" measured 1 . . 'null' \
    "FAIL the stop record reports the collector's spool loss"
else
  fail "E: synthetic-run.py could not generate the smoke run"
fi

ledger_end E

printf 'delivery-health tests: %d passed, %d failed\n' "$passed" "$failed"
[[ "$failed" -eq 0 ]]
