#!/usr/bin/env bash
# Regression tests of the ground-truth manifest tool (ground-truth.py; capacity methodology
# section 4, prerequisite P-e). Portable: needs bash (3.2 or later), python3 and jq, no lab.
# Every expectation comes from GROUND-TRUTH.md, not from the tool's output.
# Run: bash native/forge-sensor/tests/lab/ground-truth.test.sh
#
# Scenarios: 1 a valid manifest; 2 each kind of invalid manifest; 3 reconcile: loss-free, lossy
# and covered, silent loss; 4 reconcile: excess events, a control workload, a failed operation,
# an excluded close; 5 input errors and the refusal to overwrite.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
tool="$here/ground-truth.py"

for need in python3 jq; do
  command -v "$need" >/dev/null || {
    echo "$need not found" >&2
    exit 2
  }
done

work="$(mktemp -d "${TMPDIR:-/tmp}/ground-truth-test.XXXXXX")"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init ground-truth.test.sh 1 2 3 4 5
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
  printf 'FAIL: %s\n' "$*" >&2
}

# expect_exit <expected status> <description> <command...>: output in $work/out.
expect_exit() {
  local expected=$1 description=$2 status=0
  shift 2
  "$@" >"$work/out" 2>&1 || status=$?
  if [[ $status -eq $expected ]]; then
    pass
  else
    fail "$description: exit $status, expected $expected"
    sed 's/^/  | /' "$work/out" >&2
  fi
}

expect_line() {
  if grep -qE -- "$1" "$work/out"; then
    pass
  else
    fail "$2: no line matching '$1'"
    sed 's/^/  | /' "$work/out" >&2
  fi
}

gt() { python3 -I "$tool" "$@"; }

# manifest <file> <workload> <op>...: a valid manifest, one line per op, all "ok".
manifest() {
  local file=$1 workload=$2 n=0 op
  shift 2
  printf '{"schema":"agentforge.sensor.lab_ground_truth","schema_version":"1.0","workload_id":"%s","generator":"test","mode":"fixture","started_monotonic_ns":"1000","started_realtime_ns":"5000"}\n' "$workload" >"$file"
  for op in "$@"; do
    n=$((n + 1))
    printf '{"n":%d,"op":"%s","monotonic_ns":"%d","realtime_ns":"%d","target":"t%d","result":"ok"}\n' \
      "$n" "$op" $((1000 + n)) $((5000 + n)) "$n" >>"$file"
  done
  python3 -I -c '
import json, sys
from collections import Counter
ops = Counter(sys.argv[1:])
print(json.dumps({"end": True, "operations": len(sys.argv) - 1, "by_op": dict(ops),
                  "finished_monotonic_ns": "9999", "finished_realtime_ns": "9999"}))' \
    "$@" >>"$file"
}

# event <schema suffix> <kind> <workload or null>: one sensor event line on stdout.
event() {
  local schema=$1 kind=$2 workload=$3 field=operation
  [[ $schema == process_event ]] && field=event_type
  [[ $workload == null ]] || workload="\"$workload\""
  printf '{"schema":"agentforge.sensor.%s","%s":"%s","synthetic_workload_id":%s}\n' \
    "$schema" "$field" "$kind" "$workload"
}

losses() { printf '{"stages":{"queue":%d,"kernel_reservation":%d}}\n' "$1" "$2" >"$work/losses.json"; }

ledger_begin 1
manifest "$work/m1.jsonl" w-1 file_open file_close exec exit tcp_connect tcp_close
expect_exit 0 "a valid manifest" gt validate --manifest "$work/m1.jsonl"
expect_line '"valid": true' "valid is reported"
expect_line '"tcp_connect": 1' "operations are counted"
ledger_end 1

ledger_begin 2
# Each defect on a copy of the valid manifest; every one is invalid (exit 3).
check_invalid() {
  local description=$1 pattern=$2
  expect_exit 3 "$description" gt validate --manifest "$work/bad.jsonl"
  expect_line "$pattern" "$description: the problem is named"
}
sed '$d' "$work/m1.jsonl" >"$work/bad.jsonl"
check_invalid "no trailer" "incomplete"
sed 's/"n":3,/"n":4,/' "$work/m1.jsonl" >"$work/bad.jsonl"
check_invalid "a gap in n" "expected 3"
sed 's/"monotonic_ns":"1004"/"monotonic_ns":"900"/' "$work/m1.jsonl" >"$work/bad.jsonl"
check_invalid "monotonic time goes back" "goes back"
sed 's/"op":"exec"/"op":"fork"/' "$work/m1.jsonl" >"$work/bad.jsonl"
check_invalid "an unknown op" "unknown op"
sed 's/"operations": 6/"operations": 7/' "$work/m1.jsonl" >"$work/bad.jsonl"
check_invalid "a trailer count that does not match" "trailer: operations"
sed 's/"schema_version":"1.0"/"schema_version":"2.0"/' "$work/m1.jsonl" >"$work/bad.jsonl"
check_invalid "another major version" "not major 1"
sed 's/"workload_id":"w-1"/"workload_id":"w 1"/' "$work/m1.jsonl" >"$work/bad.jsonl"
check_invalid "a workload ID the sensor cannot carry" "workload_id"
{
  cat "$work/m1.jsonl"
  echo '{"n":7,"op":"exec","monotonic_ns":"2000","realtime_ns":"6000","target":"x","result":"ok"}'
} >"$work/bad.jsonl"
check_invalid "a line after the trailer" "follow the trailer"
ledger_end 2

ledger_begin 3
manifest "$work/a.jsonl" w-a file_open file_open file_close exec exit
manifest "$work/b.jsonl" w-b tcp_connect tcp_close
{
  event file_event open w-a
  event file_event open w-a
  event process_event process_exec w-a
  event process_event process_exit w-a
  event network_event tcp_connect w-b
  event network_event tcp_established w-b
  event network_event tcp_close w-b
  echo '{"schema":"agentforge.sensor.lifecycle_event","event_type":"heartbeat"}'
} >"$work/all.ndjson"
losses 0 0
expect_exit 0 "every expected event received" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/all.ndjson" --counted-losses "$work/losses.json"
expect_line '"verdict": "loss_free"' "loss-free"
expect_line '"comparison": "count_level"' "the comparison is stated as count level"
# Two events missing (one open, one tcp_established), two losses counted: lossy, covered.
grep -v -e 'tcp_established' "$work/all.ndjson" | awk '/"open"/ && !seen {seen=1; next} {print}' \
  >"$work/short.ndjson"
losses 1 1
expect_exit 1 "a shortfall covered by counted losses" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/short.ndjson" --counted-losses "$work/losses.json"
expect_line '"verdict": "lossy"' "lossy"
expect_line '"shortfall": 2' "the shortfall is counted"
losses 1 0
expect_exit 3 "a shortfall beyond the counted losses" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/short.ndjson" --counted-losses "$work/losses.json"
expect_line "silent loss" "silent loss is named"
expect_exit 3 "a shortfall with no counted losses at all" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/short.ndjson"
ledger_end 3

ledger_begin 4
losses 0 0
{
  cat "$work/all.ndjson"
  event file_event open w-a
} >"$work/excess.ndjson"
expect_exit 3 "more events than expected" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/excess.ndjson" --counted-losses "$work/losses.json"
expect_line "2 expected" "the excess is named"
{
  cat "$work/all.ndjson"
  event file_event open w-control
} >"$work/control.ndjson"
expect_exit 3 "an event of the control workload" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/control.ndjson" --control w-control \
  --counted-losses "$work/losses.json"
expect_line "control w-control" "the control is named"
expect_exit 0 "a control with no events" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/all.ndjson" --control w-control \
  --counted-losses "$work/losses.json"
sed 's/"op":"exec","monotonic_ns":"1004","realtime_ns":"5004","target":"t4","result":"ok"/"op":"exec","monotonic_ns":"1004","realtime_ns":"5004","target":"t4","result":"ENOENT"/' \
  "$work/a.jsonl" >"$work/a-failed.jsonl"
expect_exit 3 "an operation that did not succeed" gt reconcile --manifest "$work/a-failed.jsonl" \
  --manifest "$work/b.jsonl" --events "$work/all.ndjson" --counted-losses "$work/losses.json"
expect_line "not ok" "the failed operation is named"
# file_close expects nothing: a manifest of closes alone with no events is loss-free.
manifest "$work/c.jsonl" w-c file_close file_close
printf '' >"$work/none.ndjson"
expect_exit 0 "closes are excluded by rule" gt reconcile --manifest "$work/c.jsonl" \
  --events "$work/none.ndjson"
expect_line '"file_close"' "the exclusion is listed in the report"
manifest "$work/a2.jsonl" w-a exec
expect_exit 3 "two manifests for one workload" gt reconcile --manifest "$work/a.jsonl" \
  --manifest "$work/a2.jsonl" --events "$work/all.ndjson"
ledger_end 4

ledger_begin 5
expect_exit 2 "no command" gt
expect_exit 2 "a missing manifest file" gt validate --manifest "$work/absent.jsonl"
echo 'not json' >"$work/broken.jsonl"
expect_exit 2 "a manifest that is not JSON" gt validate --manifest "$work/broken.jsonl"
echo '{"stages":{"queue":-1}}' >"$work/bad-losses.json"
expect_exit 2 "negative counted losses" gt reconcile --manifest "$work/a.jsonl" \
  --events "$work/all.ndjson" --counted-losses "$work/bad-losses.json"
expect_exit 0 "a report written to a new file" gt validate --manifest "$work/m1.jsonl" \
  --json-out "$work/report.json"
if jq -e '.valid == true' "$work/report.json" >/dev/null; then pass; else fail "the report file"; fi
expect_exit 2 "an existing report file is not overwritten" gt validate --manifest "$work/m1.jsonl" \
  --json-out "$work/report.json"
expect_line "refusing to overwrite" "the refusal is named"
ledger_end 5

echo "ground-truth.test: $passed checks passed, $failed failed"
[[ $failed -eq 0 ]]
