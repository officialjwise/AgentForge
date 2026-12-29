#!/usr/bin/env bash
# Regression tests of the capacity workloads (tools/posix/af_capacity_workload.cpp; capacity
# methodology section 3, prerequisite P-k). Portable: needs bash (3.2 or later), python3 and jq,
# and the built generator; no lab, no sensor, no privilege. Each mode runs for one second at a low
# rate on this host. Its manifest is validated with ground-truth.py, then reconciled with sensor
# events synthesized from the manifest's own identities: that checks that the identities the
# generator writes are the keys the tool compares (GROUND-TRUTH.md), not that a sensor sees them.
# Run: bash native/forge-sensor/tests/lab/capacity-workload.test.sh <af_capacity_workload>
#
# Scenarios: 1 usage errors; 2 W-file; 3 W-exec, and a program that fails; 4 W-net; 5 the
# generator's own startup and teardown, excluded by rule, and a compensating omission.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
tool="$here/ground-truth.py"
generator="${1:?usage: capacity-workload.test.sh <af_capacity_workload>}"

for need in python3 jq; do
  command -v "$need" >/dev/null || {
    echo "$need not found" >&2
    exit 2
  }
done
[[ -x $generator ]] || {
  echo "not executable: $generator" >&2
  exit 2
}

work="$(mktemp -d "${TMPDIR:-/tmp}/capacity-workload-test.XXXXXX")"
# The generator takes only a normalized absolute root (no "//", as a TMPDIR ending in "/" gives).
work="$(cd -- "$work" && pwd -P)"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init capacity-workload.test.sh 1 2 3 4 5
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
  printf 'FAIL: %s\n' "$*" >&2
}

# expect_exit <expected status> <description> <command...>: stdout in $work/out, stderr in
# $work/err.
expect_exit() {
  local expected=$1 description=$2 status=0
  shift 2
  "$@" >"$work/out" 2>"$work/err" || status=$?
  if [[ $status -eq $expected ]]; then
    pass
  else
    fail "$description: exit $status, expected $expected"
    sed 's/^/  | /' "$work/err" >&2
  fi
}

# check <description> <jq filter> <file>: the filter is true of the file (a JSON document, or
# with -s the JSON lines slurped).
check() {
  local description=$1 input
  shift
  if jq -e "$@" >/dev/null 2>&1; then
    pass
  else
    fail "$description"
    # The input's last line (a manifest's trailer, or the reconciliation report) for diagnosis.
    input=${*: -1}
    [[ -f $input ]] && tail -n 1 -- "$input" | cut -c1-600 | sed 's/^/  | /' >&2
  fi
}

gt() { python3 -I "$tool" "$@"; }
gen() { "$generator" "$@"; }

# synth <manifest> <events out>: the events a sensor observing every operation would report, with
# the identity fields the tool compares, one record sequence each.
synth() {
  python3 -I -c '
import json, sys
lines = [json.loads(line) for line in open(sys.argv[1])]
workload = lines[0]["workload_id"]
sequence = 0
def emit(schema, kind_field, kind, mono, extra):
    global sequence
    sequence += 1
    record = {"schema": "agentforge.sensor." + schema, kind_field: kind, "collector_id": "c",
              "boot_id": "b", "stream_epoch": "1", "sequence": str(sequence),
              "monotonic_ns": mono, "synthetic_workload_id": workload}
    record.update(extra)
    print(json.dumps(record))
for line in lines[1:-1]:
    op, identity, mono = line["op"], line.get("identity"), line["monotonic_ns"]
    if identity is None:
        continue
    if op == "file_open":
        emit("file_event", "operation", "open", mono,
             {"process": {"pid": identity["pid"]}, "tid": identity["tid"], "path": line["target"]})
    elif op in ("exec", "exit"):
        emit("process_event", "event_type", "process_" + op, mono,
             {"process": {"pid": identity["pid"]}})
    else:
        kinds = ["tcp_connect", "tcp_established"] if op == "tcp_connect" else ["tcp_close"]
        for kind in kinds:
            emit("network_event", "operation", kind, mono, dict(identity))' "$1" >"$2"
}

printf '{"stages":{}}\n' >"$work/no-losses.json"

ledger_begin 1
expect_exit 2 "no arguments" gen
expect_exit 2 "an unknown mode" gen --mode fork --workload-id w --rate 1 --seconds 1
expect_exit 2 "a workload ID the sensor cannot carry" gen --mode net --workload-id 'w 1' --rate 1 \
  --seconds 1
expect_exit 2 "a rate of zero" gen --mode net --workload-id w --rate 0 --seconds 1
expect_exit 2 "more operations than a manifest may hold" gen --mode net --workload-id w \
  --rate 1000000 --seconds 3600
expect_exit 2 "file mode without a root" gen --mode file --workload-id w --rate 1 --seconds 1
expect_exit 2 "a relative program" gen --mode exec --workload-id w --rate 1 --seconds 1 \
  --program true
expect_exit 2 "an unknown option" gen --mode net --workload-id w --rate 1 --seconds 1 --cgroup x
expect_exit 1 "a root that does not exist" gen --mode file --workload-id w --rate 1 --seconds 1 \
  --root "$work/absent"
ledger_end 1

ledger_begin 2
mkdir "$work/files"
expect_exit 0 "W-file at 200/s for 1 s" gen --mode file --workload-id w-file --rate 200 \
  --seconds 1 --root "$work/files" --files 8
cp "$work/out" "$work/file.jsonl"
expect_exit 0 "the W-file manifest is valid" gt validate --manifest "$work/file.jsonl"
check "every open carries an identity" '.with_identity == .operations.file_open' "$work/out"
check "header: format 1.1, mode, generator_pid" -s \
  '.[0].schema_version == "1.1" and .[0].mode == "w-file" and (.[0].generator_pid | type) == "number"' \
  "$work/file.jsonl"
# The generator stops at the end of its window: an operation it could not issue in time is not
# paced, and the trailer says so (capacity methodology A-2 classifies the step from it). This host is
# shared and not real-time, so the counts below follow the trailer instead of assuming full pacing;
# full pacing is checked at a rate with ample slack (2/s) further down.
check "trailer: 200 offered, one open and one close per paced operation, no failure" -s \
  '.[-1] | .offered_operations == 200 and .paced_operations <= 200 and .by_op.file_open == .paced_operations and .by_op.file_close == .paced_operations and .failed == 0' \
  "$work/file.jsonl"
check "trailer: a shortfall is visible" -s \
  '.[-1] | .paced_operations == .offered_operations or (.achieved_per_second < 200 and .max_backlog >= 1)' \
  "$work/file.jsonl"
file_paced=$(jq -s '.[-1].paced_operations' "$work/file.jsonl")
check "the opens cycle through the eight files" -s \
  '[.[1:-1][] | select(.op == "file_open") | .target] | unique | length == 8' "$work/file.jsonl"
synth "$work/file.jsonl" "$work/file.ndjson"
expect_exit 0 "W-file reconciles at event level" gt reconcile --manifest "$work/file.jsonl" \
  --events "$work/file.ndjson" --counted-losses "$work/no-losses.json"
# shellcheck disable=SC2016 # jq variables, not shell ones
check "event level, every open matched" --argjson paced "$file_paced" \
  '.comparison == "event_level" and .workloads["w-file"].kinds["file_event:open"].matched == $paced' \
  "$work/out"
mkdir "$work/slow"
expect_exit 0 "W-file at 2/s for 1 s" gen --mode file --workload-id w-slow --rate 2 --seconds 1 \
  --root "$work/slow" --files 1
check "at 2/s every offered operation is paced" -s \
  '.[-1] | .offered_operations == 2 and .paced_operations == 2 and .by_op.file_open == 2' "$work/out"
ledger_end 2

ledger_begin 3
program=""
for candidate in /bin/true /usr/bin/true; do
  [[ -x $candidate ]] && program=$candidate && break
done
expect_exit 0 "W-exec at 50/s for 1 s" gen --mode exec --workload-id w-exec --rate 50 --seconds 1 \
  --program "$program"
cp "$work/out" "$work/exec.jsonl"
expect_exit 0 "the W-exec manifest is valid" gt validate --manifest "$work/exec.jsonl"
# shellcheck disable=SC2016 # jq variables, not shell ones
check "each exec and its exit name the same child, and the children differ" -s \
  '.[-1] as $t | [.[1:-1][] | select(.op == "exec") | .identity.pid] as $e | [.[1:-1][] | select(.op == "exit") | .identity.pid] as $x | $t.offered_operations == 50 and $t.paced_operations <= 50 and ($e == $x) and ($e | unique | length) == $t.paced_operations' \
  "$work/exec.jsonl"
check "W-exec trailer: a shortfall is visible" -s \
  '.[-1] | .paced_operations == .offered_operations or (.achieved_per_second < 50 and .max_backlog >= 1)' \
  "$work/exec.jsonl"
exec_paced=$(jq -s '.[-1].paced_operations' "$work/exec.jsonl")
synth "$work/exec.jsonl" "$work/exec.ndjson"
expect_exit 0 "W-exec reconciles at event level" gt reconcile --manifest "$work/exec.jsonl" \
  --events "$work/exec.ndjson" --counted-losses "$work/no-losses.json"
# shellcheck disable=SC2016 # jq variables, not shell ones
check "every exec and exit matched" --argjson paced "$exec_paced" \
  '.workloads["w-exec"].kinds["process_event:process_exec"].matched == $paced and .workloads["w-exec"].kinds["process_event:process_exit"].matched == $paced' \
  "$work/out"
falsy=""
for candidate in /bin/false /usr/bin/false; do
  [[ -x $candidate ]] && falsy=$candidate && break
done
expect_exit 1 "a program that exits with status 1" gen --mode exec --workload-id w-exec \
  --rate 5 --seconds 1 --program "$falsy"
cp "$work/out" "$work/false.jsonl"
check "its exits are recorded with their status" -s \
  '[.[1:-1][] | select(.op == "exit") | .result] | unique == ["exit_status_1"]' "$work/false.jsonl"
synth "$work/false.jsonl" "$work/false.ndjson"
expect_exit 3 "a trial with a failed operation is invalid" gt reconcile \
  --manifest "$work/false.jsonl" --events "$work/false.ndjson" \
  --counted-losses "$work/no-losses.json"
ledger_end 3

ledger_begin 4
expect_exit 0 "W-net at 100/s for 1 s" gen --mode net --workload-id w-net --rate 100 --seconds 1
cp "$work/out" "$work/net.jsonl"
expect_exit 0 "the W-net manifest is valid" gt validate --manifest "$work/net.jsonl"
# shellcheck disable=SC2016 # jq variables, not shell ones
check "each connection's identity names the listener and a local port" -s \
  '(.[0].listener | split(":")[1] | tonumber) as $port | .[-1] as $t | $t.offered_operations == 100 and $t.paced_operations <= 100 and ([.[1:-1][] | select(.op == "tcp_connect") | .identity] | length == $t.paced_operations and all(.dst_port == $port and .dst_addr == "127.0.0.1" and .src_port > 0))' \
  "$work/net.jsonl"
check "W-net trailer: a shortfall is visible" -s \
  '.[-1] | .paced_operations == .offered_operations or (.achieved_per_second < 100 and .max_backlog >= 1)' \
  "$work/net.jsonl"
net_paced=$(jq -s '.[-1].paced_operations' "$work/net.jsonl")
check "one close per connect, with the same identity" -s \
  '[.[1:-1][] | select(.op == "tcp_connect") | .identity] == [.[1:-1][] | select(.op == "tcp_close") | .identity]' \
  "$work/net.jsonl"
synth "$work/net.jsonl" "$work/net.ndjson"
expect_exit 0 "W-net reconciles at event level" gt reconcile --manifest "$work/net.jsonl" \
  --events "$work/net.ndjson" --counted-losses "$work/no-losses.json"
# shellcheck disable=SC2016 # jq variables, not shell ones
check "connect, established and close all matched" --argjson paced "$net_paced" \
  '[.workloads["w-net"].kinds[] | .matched] == [$paced, $paced, $paced]' "$work/out"
ledger_end 4

ledger_begin 5
# The generator's own loader open before its window and its exit after it: excluded by rule.
python3 -I -c '
import json, sys
lines = [json.loads(line) for line in open(sys.argv[1])]
header, trailer = lines[0], lines[-1]
pid, workload = header["generator_pid"], header["workload_id"]
before = int(header["started_monotonic_ns"]) - 1
after = int(trailer["finished_monotonic_ns"]) + 1
for kind_field, schema, kind, mono, extra in (
    ("operation", "file_event", "open", before,
     {"process": {"pid": pid}, "tid": pid, "path": "/usr/lib/libc.so.6"}),
    ("event_type", "process_event", "process_exit", after, {"process": {"pid": pid}})):
    record = {"schema": "agentforge.sensor." + schema, kind_field: kind,
              "monotonic_ns": str(mono), "synthetic_workload_id": workload}
    record.update(extra)
    print(json.dumps(record))' "$work/file.jsonl" >"$work/self.ndjson"
cat "$work/file.ndjson" >>"$work/self.ndjson"
expect_exit 0 "the generator's startup and teardown are excluded" gt reconcile \
  --manifest "$work/file.jsonl" --events "$work/self.ndjson" \
  --counted-losses "$work/no-losses.json"
check "and counted" '.workloads["w-file"].excluded_generator_outside_window == 2' "$work/out"
# One open lost and another reported twice: equal counts, invalid at event level.
python3 -I -c '
import json, sys
events = [json.loads(line) for line in open(sys.argv[1])]
opens = [index for index, event in enumerate(events) if event.get("operation") == "open"]
duplicate = dict(events[opens[1]])
duplicate["sequence"] = str(10**6)
events[opens[0]] = duplicate
for event in events:
    print(json.dumps(event))' "$work/file.ndjson" >"$work/comp.ndjson"
expect_exit 3 "a compensating omission in a generator manifest" gt reconcile \
  --manifest "$work/file.jsonl" --events "$work/comp.ndjson" --counted-losses "$work/no-losses.json"
check "is named" '.problems | any(test("compensating omission"))' "$work/out"
ledger_end 5

echo "capacity-workload.test: $passed checks passed, $failed failed"
[[ $failed -eq 0 ]]
