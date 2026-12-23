#!/usr/bin/env bash
# Regression tests of the ground-truth manifest tool (ground-truth.py; capacity methodology
# section 4, prerequisite P-e). Portable: needs bash (3.2 or later), python3 and jq, no lab.
# Every expectation comes from GROUND-TRUTH.md, not from the tool's output.
# Run: bash native/forge-sensor/tests/lab/ground-truth.test.sh
#
# Scenarios: 1 a valid manifest; 2 each kind of invalid manifest; 3 reconcile: loss-free, lossy
# and covered, silent loss; 4 reconcile: excess events, a control workload, a failed operation,
# an excluded close; 5 input errors and the refusal to overwrite; 6 event level (format 1.1):
# identities validated, matching, compensating omissions, duplicates, repeated records, unexpected
# identities, a lossy event-level run and a mixed comparison; 7 the rule for the generator's own
# startup and teardown (generator_pid and the operation window).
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
ledger_init ground-truth.test.sh 1 2 3 4 5 6 7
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

ledger_begin 6
# idmanifest <file> <workload> <op|target|identity JSON or ->...: a valid 1.1 manifest.
idmanifest() {
  local file=$1 workload=$2
  shift 2
  python3 -I -c '
import json, sys
from collections import Counter
workload, specs = sys.argv[1], sys.argv[2:]
import os
header = {"schema": "agentforge.sensor.lab_ground_truth", "schema_version": "1.1",
          "workload_id": workload, "generator": "test", "mode": "fixture",
          "started_monotonic_ns": "1000", "started_realtime_ns": "5000"}
if os.environ.get("GT_GENERATOR_PID"):
    header["generator_pid"] = json.loads(os.environ["GT_GENERATOR_PID"])
print(json.dumps(header))
ops = Counter()
for n, spec in enumerate(specs, start=1):
    op, target, identity = spec.split("|")
    ops[op] += 1
    line = {"n": n, "op": op, "monotonic_ns": str(1000 + 10 * n),
            "realtime_ns": str(5000 + 10 * n), "target": target, "result": "ok"}
    if identity != "-":
        line["identity"] = json.loads(identity)
    print(json.dumps(line))
print(json.dumps({"end": True, "operations": len(specs), "by_op": dict(ops),
                  "finished_monotonic_ns": "9999", "finished_realtime_ns": "9999"}))' \
    "$workload" "$@" >"$file"
}
# Sensor events with the identity fields. seq is the record sequence; mono its monotonic time.
fopen() { printf '{"schema":"agentforge.sensor.file_event","operation":"open","collector_id":"c","boot_id":"b","stream_epoch":"1","sequence":"%s","monotonic_ns":"%s","process":{"pid":%s},"tid":%s,"path":"%s","synthetic_workload_id":"%s"}\n' "$@"; }
proc() { printf '{"schema":"agentforge.sensor.process_event","event_type":"%s","collector_id":"c","boot_id":"b","stream_epoch":"1","sequence":"%s","monotonic_ns":"%s","process":{"pid":%s},"synthetic_workload_id":"%s"}\n' "$@"; }
net() { printf '{"schema":"agentforge.sensor.network_event","operation":"%s","collector_id":"c","boot_id":"b","stream_epoch":"1","sequence":"%s","monotonic_ns":"%s","src_port":%s,"dst_addr":"%s","dst_port":%s,"synthetic_workload_id":"%s"}\n' "$@"; }
socket='{"src_port":40001,"dst_addr":"10.0.0.1","dst_port":8080}'
idmanifest "$work/e.jsonl" w-e \
  'file_open|/lab/1|{"pid":10,"tid":10}' 'file_open|/lab/2|{"pid":10,"tid":10}' \
  'exec|/bin/true|{"pid":20}' 'exit|/bin/true|{"pid":20}' \
  "tcp_connect|10.0.0.1:8080|$socket" "tcp_close|10.0.0.1:8080|$socket" 'file_close|/lab/1|-'
expect_exit 0 "a 1.1 manifest with identities" gt validate --manifest "$work/e.jsonl"
expect_line '"with_identity": 6' "identities are counted"
{
  fopen 1 1011 10 10 /lab/1 w-e
  fopen 2 1021 10 10 /lab/2 w-e
  proc process_exec 3 1031 20 w-e
  proc process_exit 4 1041 20 w-e
  net tcp_connect 5 1051 40001 10.0.0.1 8080 w-e
  net tcp_established 6 1052 40001 10.0.0.1 8080 w-e
  net tcp_close 7 1061 40001 10.0.0.1 8080 w-e
} >"$work/e.ndjson"
losses 0 0
expect_exit 0 "every operation matched by identity" gt reconcile --manifest "$work/e.jsonl" \
  --events "$work/e.ndjson" --counted-losses "$work/losses.json"
expect_line '"comparison": "event_level"' "the comparison is stated as event level"
expect_line '"event_level_completeness": "matched_by_identity"' "completeness by identity"
expect_line '"matched": 2' "two opens matched"

# A compensating omission: /lab/1 lost, /lab/2 reported twice. The counts balance.
sed -e '/"path":"\/lab\/1"/d' "$work/e.ndjson" >"$work/comp.ndjson"
fopen 8 1022 10 10 /lab/2 w-e >>"$work/comp.ndjson"
expect_exit 3 "a compensating omission is invalid at event level" gt reconcile \
  --manifest "$work/e.jsonl" --events "$work/comp.ndjson" --counted-losses "$work/losses.json"
expect_line "compensating omission" "the compensating omission is named"
expect_line '"missing_operations": \[' "the missing operation is listed"
if jq -e '.workloads["w-e"].kinds["file_event:open"].missing_operations == [1]' "$work/out" \
  >/dev/null; then pass; else fail "operation 1 is the one missing"; fi
# The same events against the manifest without identities: the counts balance and the tool says
# loss-free, but only at count level, and it says event-level completeness is not established.
python3 -I -c '
import json, sys
for line in open(sys.argv[1]):
    value = json.loads(line)
    value.pop("identity", None)
    if "schema_version" in value:
        value["schema_version"] = "1.0"
    print(json.dumps(value))' "$work/e.jsonl" >"$work/e-count.jsonl"
expect_exit 0 "count level cannot see it" gt reconcile --manifest "$work/e-count.jsonl" \
  --events "$work/comp.ndjson" --counted-losses "$work/losses.json"
expect_line '"comparison": "count_level"' "and says it compared counts"
expect_line '"event_level_completeness": "not_established' "and does not claim completeness"

# A duplicate alone: one exec reported twice under different sequences, nothing missing.
{
  cat "$work/e.ndjson"
  proc process_exec 9 1032 20 w-e
} >"$work/dup.ndjson"
expect_exit 3 "a duplicate event is invalid" gt reconcile --manifest "$work/e.jsonl" \
  --events "$work/dup.ndjson" --counted-losses "$work/losses.json"
expect_line "1 duplicate process_exec" "the duplicate is named"
# The same record twice (same collector, boot, epoch and sequence): counted once, invalid.
{
  cat "$work/e.ndjson"
  proc process_exec 3 1031 20 w-e
} >"$work/repeat.ndjson"
expect_exit 3 "a repeated record is invalid" gt reconcile --manifest "$work/e.jsonl" \
  --events "$work/repeat.ndjson" --counted-losses "$work/losses.json"
expect_line "1 record\(s\) repeated" "the repeated record is named"
if jq -e '.workloads["w-e"].kinds["process_event:process_exec"].received == 1' "$work/out" >/dev/null; then
  pass
else
  fail "a repeated record is counted once"
fi
# An exit of another PID in place of the expected one: missing and unexpected.
sed -e 's/"event_type":"process_exit","collector_id":"c","boot_id":"b","stream_epoch":"1","sequence":"4","monotonic_ns":"1041","process":{"pid":20}/"event_type":"process_exit","collector_id":"c","boot_id":"b","stream_epoch":"1","sequence":"4","monotonic_ns":"1041","process":{"pid":99}/' \
  "$work/e.ndjson" >"$work/other.ndjson"
expect_exit 3 "an exit of an unknown PID" gt reconcile --manifest "$work/e.jsonl" \
  --events "$work/other.ndjson" --counted-losses "$work/losses.json"
expect_line "1 unexpected process_exit" "the unexpected event is named"
expect_line "compensating omission" "and the hidden miss"
# Lossy at event level: tcp_established lost, one loss counted.
grep -v tcp_established "$work/e.ndjson" >"$work/lossy.ndjson"
losses 1 0
expect_exit 1 "an event-level miss covered by counted losses" gt reconcile \
  --manifest "$work/e.jsonl" --events "$work/lossy.ndjson" --counted-losses "$work/losses.json"
expect_line '"verdict": "lossy"' "lossy"
if jq -e '.workloads["w-e"].kinds["network_event:tcp_established"].missing_operations == [5]' \
  "$work/out" >/dev/null; then pass; else fail "the connect is the missing operation"; fi
losses 0 0
expect_exit 3 "an event-level miss with nothing counted" gt reconcile \
  --manifest "$work/e.jsonl" --events "$work/lossy.ndjson" --counted-losses "$work/losses.json"
expect_line "silent loss" "silent loss is named"
# Mixed: one open without an identity keeps the opens at count level.
idmanifest "$work/mix.jsonl" w-e 'file_open|/lab/1|-' 'file_open|/lab/2|{"pid":10,"tid":10}' \
  'exec|/bin/true|{"pid":20}' 'exit|/bin/true|{"pid":20}' \
  "tcp_connect|10.0.0.1:8080|$socket" "tcp_close|10.0.0.1:8080|$socket"
expect_exit 0 "a mixed comparison" gt reconcile --manifest "$work/mix.jsonl" \
  --events "$work/e.ndjson" --counted-losses "$work/losses.json"
expect_line '"comparison": "mixed"' "the comparison is stated as mixed"
if jq -e '.workloads["w-e"].kinds["file_event:open"].comparison == "count_level"' "$work/out" \
  >/dev/null; then pass; else fail "the opens are compared by count"; fi
expect_line '"event_level_completeness": "not_established' "completeness is not claimed"
# Identity validation.
idmanifest "$work/bad.jsonl" w-x 'exec|/bin/true|{"pid":20,"tid":3}'
check_invalid "an identity with another field" "identity must have exactly"
idmanifest "$work/bad.jsonl" w-x 'file_close|/lab/1|{"pid":20}'
check_invalid "an identity on an operation with nothing to identify" "nothing to identify"
idmanifest "$work/bad.jsonl" w-x 'tcp_close|x|{"src_port":0,"dst_addr":"10.0.0.1","dst_port":80}'
check_invalid "a port out of range" "out of range"
idmanifest "$work/bad.jsonl" w-x 'exec|/bin/true|{"pid":true}'
check_invalid "a boolean PID" "out of range"
ledger_end 6

ledger_begin 7
# The generator is PID 10 (the opens' PID); its window is 1000 to 9999.
GT_GENERATOR_PID=10 idmanifest "$work/g.jsonl" w-e \
  'file_open|/lab/1|{"pid":10,"tid":10}' 'file_open|/lab/2|{"pid":10,"tid":10}' \
  'exec|/bin/true|{"pid":20}' 'exit|/bin/true|{"pid":20}' \
  "tcp_connect|10.0.0.1:8080|$socket" "tcp_close|10.0.0.1:8080|$socket"
expect_exit 0 "a manifest with generator_pid" gt validate --manifest "$work/g.jsonl"
# Its loader's open before the window and its own exit after it are excluded by rule.
{
  fopen 20 500 10 10 /usr/lib/libc.so.6 w-e
  cat "$work/e.ndjson"
  proc process_exit 21 20000 10 w-e
} >"$work/g.ndjson"
expect_exit 0 "the generator's own startup and teardown are excluded" gt reconcile \
  --manifest "$work/g.jsonl" --events "$work/g.ndjson" --counted-losses "$work/losses.json"
if jq -e '.workloads["w-e"].excluded_generator_outside_window == 2' "$work/out" >/dev/null; then
  pass
else
  fail "the two excluded events are counted"
fi
# Inside the window, an event of the generator that no operation explains is unexpected.
{
  cat "$work/g.ndjson"
  fopen 22 1500 10 10 /lab/9 w-e
} >"$work/g-inside.ndjson"
expect_exit 3 "an unexplained event of the generator inside its window" gt reconcile \
  --manifest "$work/g.jsonl" --events "$work/g-inside.ndjson" --counted-losses "$work/losses.json"
expect_line "1 unexpected open" "the event is named"
# Another process before the window is not the generator: not excluded.
{
  cat "$work/g.ndjson"
  fopen 23 500 11 11 /usr/lib/libc.so.6 w-e
} >"$work/g-other.ndjson"
expect_exit 3 "another process before the window" gt reconcile --manifest "$work/g.jsonl" \
  --events "$work/g-other.ndjson" --counted-losses "$work/losses.json"
# Without generator_pid nothing is excluded: the loader's open is unexpected.
expect_exit 3 "no generator_pid, no exclusion" gt reconcile --manifest "$work/e.jsonl" \
  --events "$work/g.ndjson" --counted-losses "$work/losses.json"
GT_GENERATOR_PID='"10"' idmanifest "$work/bad.jsonl" w-e 'exec|/bin/true|{"pid":20}'
check_invalid "a generator_pid that is not a PID" "generator_pid"
ledger_end 7

echo "ground-truth.test: $passed checks passed, $failed failed"
[[ $failed -eq 0 ]]
