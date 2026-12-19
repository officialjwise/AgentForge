#!/usr/bin/env bash
# Process-level crash tests of Phase 1D delivery, with the real binaries over TLS 1.3 on 127.0.0.1
# (portable: macOS and Linux, no privileges). Everything sent is a synthetic fixture.
#
#   A. The receiver exits (_Exit(86)) after the 3rd batch is durable and before its ACK. A new
#      receiver on the same port and state directory takes over; the collector settles the stored
#      batch from the new HELLO_ACK's durable coverage (or resends it and is answered duplicate),
#      resends the rest, nothing is stored twice, and the whole stream ends contiguous at the
#      receiver.
#   B. The collector is killed (SIGKILL) during a long replay, then started again on the same state
#      directory. Every batch that reached the spool arrives exactly once, the killed run's stream
#      is contiguous from 1 at the receiver (its tail, still in memory at the kill, is gone: the
#      stream has no sensor_stop, which is how a reader sees that a crash may have lost events),
#      and the next run uses the next stream epoch, never the killed run's.
#   C. Scenario C1 (DEC-1D-41; pre-merge validation plan, section 4): a known persisted backlog,
#      then SIGKILL. The collector runs with no receiver listening; an independent audit of its
#      spool (forge-sensor-spool-audit, written from spool/FORMAT.md without the spool library)
#      establishes the backlog B, the same in two audits at least 1 s apart, before the kill and
#      again after it. The restarted collector delivers exactly B's records (batch IDs and payload
#      bytes, field for field, in order, under B's nonce, once) before its own epoch, and a third
#      start sends nothing that was settled. It prints the mapping of B: for each spool record
#      (one sealed batch) its sequence range, its data events and lifecycle records, and the
#      payload digest shared by the audit and the receiver log. The negative self-tests N1 (a
#      reachable receiver: no backlog can be established), N2 (a record tampered with after the
#      kill: not counted, reported unauthenticated) and N3 (an empty state directory) must fail the
#      backlog step.
#
#   collector_crash_test.sh MOCK_COLLECTOR TEST_RECEIVER DEV_PKI FIXTURE SPOOL_AUDIT
#
# Exit codes: 0 pass, 1 a check failed, 2 usage or environment error.
set -euo pipefail

if [[ $# -ne 5 ]]; then
  echo "usage: collector_crash_test.sh MOCK_COLLECTOR TEST_RECEIVER DEV_PKI FIXTURE SPOOL_AUDIT" >&2
  exit 2
fi
collector_bin=$1
receiver_bin=$2
pki_bin=$3
fixture=$4
audit_bin=$5
command -v python3 >/dev/null || { echo "collector_crash_test: python3 is required" >&2; exit 2; }
# Scenario C fails, never skips, without its audit tools (plan section 4.5).
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
frames_check="${here}/../../spool/audit/spool_frames_check.py"
[[ -x "${audit_bin}" && -r "${frames_check}" ]] ||
  { echo "collector_crash_test: the spool audit tools are missing: ${audit_bin} ${frames_check}" >&2; exit 2; }

# The configuration takes absolute paths without empty segments: no trailing slash of TMPDIR, and
# the physical path (on macOS /var is a link to /private/var).
temporary_root=${TMPDIR:-/tmp}
work=$(mktemp -d "${temporary_root%/}/agentforge-crash-XXXXXX")
work=$(cd "${work}" && pwd -P)
pids=()
cleanup() {
  for pid in "${pids[@]}"; do
    kill -TERM "${pid}" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  rm -rf "${work}"
}
# The scenario ledger judges at exit that every scenario, scenario C1's negative self-tests
# included, ran once, in order, to its end: a script that stops early with status 0 cannot pass
# (scripts/testing/scenario-ledger.sh).
# shellcheck source=scripts/testing/scenario-ledger.sh
. "${here}/../../../../scripts/testing/scenario-ledger.sh"
ledger_on_exit cleanup
ledger_init collector_crash_test.sh A B C1-backlog C1-N2 C1-N3 C1-recovery C1-N1

collector_id=crash-collector-1
fail() {
  echo "collector_crash_test: FAIL: $*" >&2
  exit 1
}

# Waits until a file exists and is not empty, for at most $2 seconds.
wait_for_file() {
  local file=$1 seconds=$2 waited=0
  while [[ ! -s "${file}" ]]; do
    sleep 0.1
    waited=$((waited + 1))
    if ((waited > seconds * 10)); then
      return 1
    fi
  done
}

"${pki_bin}" --out "${work}/pki" --collector "${collector_id}" --no-negative >/dev/null
printf '{"format":"agentforge.sensor.receiver_enrollment","version":1,"collectors":["%s"]}\n' \
  "${collector_id}" >"${work}/enrollment.json"

# wait_exit PID SECONDS: waits for the process to end, for at most SECONDS; sets exit_status. Fails
# the test on the timeout.
wait_exit() {
  local pid=$1 seconds=$2 waited=0
  while kill -0 "${pid}" 2>/dev/null; do
    sleep 0.1
    waited=$((waited + 1))
    if ((waited > seconds * 10)); then
      fail "process ${pid} did not end within ${seconds} s"
    fi
  done
  exit_status=0
  wait "${pid}" || exit_status=$?
}

# start_receiver NAME STATE_DIR LISTEN [extra options...]: starts it in the background; its PID is
# in receiver_pid and its port in receiver_port.
start_receiver() {
  local name=$1 state=$2 listen=$3
  shift 3
  mkdir -p "${state}"
  chmod 700 "${state}"
  rm -f "${work}/${name}.port"
  "${receiver_bin}" --ca "${work}/pki/ca.crt" --cert "${work}/pki/receiver.crt" \
    --key "${work}/pki/receiver.key" --enrollment "${work}/enrollment.json" --state-dir "${state}" \
    --listen "${listen}" --port-file "${work}/${name}.port" --summary "${work}/${name}.json" \
    --heartbeat-interval-ms 1000 "$@" >"${work}/${name}.out" 2>"${work}/${name}.err" &
  receiver_pid=$!
  pids+=("${receiver_pid}")
  wait_for_file "${work}/${name}.port" 20 || fail "receiver ${name} did not report its port"
  receiver_port=$(<"${work}/${name}.port")
}

# write_config STATE_DIR PORT [PIPELINE_MEMBERS]: a configuration 1.3 with the mock source and
# lifecycle events; PIPELINE_MEMBERS (JSON members) add pipeline settings.
write_config() {
  local pipeline_extra=${3:-}
  [[ -z "${pipeline_extra}" ]] || pipeline_extra=",${pipeline_extra}"
  cat >"${work}/collector.json" <<EOF
{"schema":"agentforge.sensor.config","schema_version":"1.3","config_version":"crash-test-1",
 "collector_id":"${collector_id}","profile":"development","source":{"kind":"mock"},
 "pipeline":{"lifecycle_events":true${pipeline_extra}},
 "spool":{"directory":"$1"},
 "delivery":{"host":"127.0.0.1","port":$2,"server_name":"localhost",
  "ca_file":"${work}/pki/ca.crt","cert_file":"${work}/pki/collector-${collector_id}.crt",
  "key_file":"${work}/pki/collector-${collector_id}.key",
  "batch_max_events":8,"backoff_base_ms":20,"backoff_cap_ms":200}}
EOF
}

# The Python checks below start with this prelude. dec(value) accepts a canonical decimal string
# only (docs/api/conventions.md): the mock collector's summary version 2 writes its 64-bit values
# so (DC-SEN-038), and the checks compare them as strings, exactly, never as floating point.
cat >"${work}/prelude.py" <<'PRELUDE'
import json
import re
import sys


def dec(value):
    assert (isinstance(value, str) and re.fullmatch(r"0|[1-9][0-9]{0,19}", value)
            and int(value) < 2 ** 64), ("not a canonical decimal string", value)
    return value


def mock_summary(path):
    summary = json.load(open(path))
    assert summary["format"] == "agentforge.sensor.mock_collector_summary", summary["format"]
    assert summary["version"] == 2, summary["version"]
    for value in (summary["stream_epoch"], summary["last_sequence"], summary["loss"]["spool"],
                  summary["loss"]["transport"]):
        dec(value)
    return summary


def receiver_log(state_dir, collector):
    """The receiver's batch log (receiver/README.md, "Batch log"), read without the receiver's
    code: every entry of every segment in order, its checksum verified, its BATCH payload decoded."""
    import hashlib
    import os
    directory = os.path.join(state_dir, "collectors", "c_" + collector)
    entries = []
    for name in sorted(os.listdir(directory)):
        assert name.startswith("log-") and name.endswith(".afrl"), name
        data = open(os.path.join(directory, name), "rb").read()
        assert data[:8] == b"AFRCVLOG" and data[8:10] == b"\x00\x01", (name, data[:12])
        offset = 12
        while offset < len(data):
            length = int.from_bytes(data[offset:offset + 4], "big")
            assert 1 <= length <= 1048576 and offset + 4 + length + 32 <= len(data), (name, offset)
            payload = data[offset + 4:offset + 4 + length]
            checksum = data[offset + 4 + length:offset + 4 + length + 32]
            expected = hashlib.sha256(b"agentforge.sensor.receiver.log-entry.v1\x00" + payload)
            assert checksum == expected.digest(), ("log entry checksum", name, offset)
            batch = json.loads(payload)
            entries.append({"segment": name, "batch_id": batch["batch_id"],
                            "payload_sha256": hashlib.sha256(payload).hexdigest(),
                            "collector_id": batch["collector_id"], "boot_id": batch["boot_id"],
                            "stream_epoch": dec(batch["stream_epoch"]),
                            "stream_nonce": batch["stream_nonce"],
                            "first_sequence": dec(batch["first_sequence"]),
                            "last_sequence": dec(batch["last_sequence"]),
                            "events": batch["events"], "loss_markers": batch["loss_markers"]})
            offset += 4 + length + 32
    return entries
PRELUDE

# check SCRIPT MESSAGE: runs a Python check (after the prelude) over the JSON files of the work
# directory, with the work directory, the collector ID and the fixture as its arguments; fails the
# test with MESSAGE when it raises.
check() {
  { cat "${work}/prelude.py"; printf '%s\n' "$1"; } |
    python3 -I - "${work}" "${collector_id}" "${fixture}" || fail "$2"
}

# --- A: the receiver crashes between store and ACK ---------------------------------------------
ledger_begin A
start_receiver a1 "${work}/receiver-a" 127.0.0.1:0 --crash-after-stored 3 --crash-mode exit
port_a=${receiver_port}
receiver_a1=${receiver_pid}
write_config "${work}/collector-a" "${port_a}"
"${collector_bin}" --config "${work}/collector.json" --fixture "${fixture}" --repeat 20 \
  --drain-timeout-ms 30000 --summary "${work}/ca.json" >"${work}/ca.out" 2>"${work}/ca.err" &
collector_a=$!
pids+=("${collector_a}")

# The receiver reaches its crash point while the collector still runs.
waited=0
while kill -0 "${receiver_a1}" 2>/dev/null; do
  kill -0 "${collector_a}" 2>/dev/null ||
    fail "A: the collector ended before the receiver's crash point: $(<"${work}/ca.err")"
  sleep 0.1
  waited=$((waited + 1))
  ((waited <= 600)) || fail "A: the receiver did not reach its crash point within 60 s"
done
wait_exit "${receiver_a1}" 1
[[ ${exit_status} -eq 86 ]] || fail "A: the receiver should exit 86 at its crash point, got ${exit_status}"
start_receiver a2 "${work}/receiver-a" "127.0.0.1:${port_a}"
receiver_a2=${receiver_pid}
wait_exit "${collector_a}" 120
[[ ${exit_status} -eq 0 ]] ||
  fail "A: the collector should drain (exit 0), got ${exit_status}: $(<"${work}/ca.err")"
kill -TERM "${receiver_a2}"
wait_exit "${receiver_a2}" 30
[[ ${exit_status} -eq 0 ]] || fail "A: the second receiver should stop cleanly, got ${exit_status}"

check '
import json, sys
work, collector = sys.argv[1], sys.argv[2]
c = mock_summary(work + "/ca.json")
r = json.load(open(work + "/a2.json"))
streams = [s for s in r["stream_state"]["streams"] if s["collector_id"] == collector
           and s["boot_id"] == c["boot_id"] and s["stream_epoch"] == c["stream_epoch"]]
assert len(streams) == 1, "the stream is not at the receiver"
held = streams[0]
assert held["highest_contiguous_sequence"] == c["last_sequence"], (held, c["last_sequence"])
assert held["ranges"] == [], held["ranges"]
assert r["store"]["recovery"]["entries"] >= 3, r["store"]["recovery"]
assert r["store"]["recovery"]["duplicate_entries"] == 0, r["store"]["recovery"]
# The batch stored before the crash is settled by the new HELLO_ACK coverage, or resent and answered
# duplicate: either way the collector learns it is durable, and it is never stored twice.
settled = c["sender"]["settled_by_coverage"] + r["batches"]["duplicate"]
assert settled >= 1, (c["sender"], r["batches"])
assert c["loss"]["spool"] == "0" and c["loss"]["transport"] == "0", c["loss"]
print("A: stream epoch %s contiguous to %s at the receiver; after the crash %d batch(es) settled "
      "by HELLO_ACK coverage and %d answered duplicate; none stored twice"
      % (c["stream_epoch"], c["last_sequence"], c["sender"]["settled_by_coverage"],
         r["batches"]["duplicate"]))
' "A: the stream is not whole at the receiver"

ledger_end A

# --- B: the collector is killed during a run, then restarted -----------------------------------
ledger_begin B
start_receiver b "${work}/receiver-b" 127.0.0.1:0
receiver_b=${receiver_pid}
write_config "${work}/collector-b" "${receiver_port}"
"${collector_bin}" --config "${work}/collector.json" --fixture "${fixture}" --repeat 200000 \
  --ready-file "${work}/b1.ready" >"${work}/b1.out" 2>"${work}/b1.err" &
collector_b1=$!
pids+=("${collector_b1}")
wait_for_file "${work}/b1.ready" 20 || fail "B: the first collector did not start"
sleep 1
kill -0 "${collector_b1}" 2>/dev/null || fail "B: the first collector ended before the kill; raise --repeat"
kill -KILL "${collector_b1}"
wait_exit "${collector_b1}" 10
[[ ${exit_status} -eq 137 ]] || fail "B: the first collector should die of SIGKILL, got ${exit_status}"

"${collector_bin}" --config "${work}/collector.json" --fixture "${fixture}" --repeat 1 \
  --drain-timeout-ms 60000 --summary "${work}/b2.json" >"${work}/b2.out" 2>"${work}/b2.err" ||
  fail "B: the restarted collector should drain (exit 0): $(<"${work}/b2.err")"
kill -TERM "${receiver_b}"
wait_exit "${receiver_b}" 30
[[ ${exit_status} -eq 0 ]] || fail "B: the receiver should stop cleanly, got ${exit_status}"

check '
import json, sys
work, collector = sys.argv[1], sys.argv[2]
c = mock_summary(work + "/b2.json")
r = json.load(open(work + "/b.json"))
mine = {s["stream_epoch"]: s for s in r["stream_state"]["streams"]
        if s["collector_id"] == collector and s["boot_id"] == c["boot_id"]}
assert c["stream_epoch"] == "2", "the restart must take the next epoch, got %s" % c["stream_epoch"]
assert set(mine) == {"1", "2"}, sorted(mine)
killed, restarted = mine["1"], mine["2"]
assert killed["ranges"] == [], killed["ranges"]
assert killed["highest_contiguous_sequence"] is not None, killed
assert restarted["highest_contiguous_sequence"] == c["last_sequence"], (restarted, c)
assert restarted["ranges"] == [], restarted["ranges"]
assert r["store"]["recovery"]["duplicate_entries"] == 0, r["store"]["recovery"]
assert c["sender"]["pending_records"] == 0, c["sender"]
print("B: killed run (epoch 1) contiguous from 1 to %s at the receiver, no hole; restarted run "
      "(epoch 2) complete to %s" % (killed["highest_contiguous_sequence"], c["last_sequence"]))
' "B: the streams are not as expected at the receiver"

ledger_end B

# --- C: a known persisted backlog, then SIGKILL (scenario C1) ----------------------------------
ledger_begin C1-backlog
# audit_spool STATE_DIR OUT: the independent audit (with the payload bytes) to OUT; the audit's
# exit status (0 nothing wrong, 1 integrity findings, 2 an error).
audit_spool() {
  local status=0
  "${audit_bin}" --state-dir "$1" --payloads >"$2" 2>"$2.err" || status=$?
  return "${status}"
}

# establish_backlog STATE_DIR OUT: audits STATE_DIR until two consecutive audits at least 1 s apart
# report the same records (at most 30 audits), then checks that they are a backlog: at least one
# record, every one an unsettled batch of a single stream of epoch 1, contiguous from sequence 1,
# no record ID twice. Writes the settled audit to OUT; returns 1, with the reason on stderr, when
# an audit fails or reports a finding, the records never settle, or they are not such a backlog.
establish_backlog() {
  local dir=$1 out=$2 attempt status
  for attempt in $(seq 1 30); do
    status=0
    audit_spool "${dir}" "${out}.next" || status=$?
    if [[ ${status} -ne 0 ]]; then
      echo "the audit failed or reported findings (exit ${status}): $(head -c 300 "${out}.next.err")" >&2
      return 1
    fi
    if [[ ${attempt} -gt 1 ]] &&
      python3 -I -c 'import json, sys; a, b = (json.load(open(p))["records"] for p in sys.argv[1:3]); sys.exit(0 if a == b else 1)' \
        "${out}.previous" "${out}.next"; then
      mv -- "${out}.next" "${out}"
      { cat "${work}/prelude.py"; cat <<'BACKLOG'
import json, sys
def need(ok, why):
    if not ok:
        print("no backlog: " + why, file=sys.stderr)
        sys.exit(1)
records = json.load(open(sys.argv[3]))["records"]
need(records, "no record in the spool")
need(all(r["kind"] == "batch" for r in records), "a record is not a batch")
need(all(r["settled"] == "unsettled" for r in records),
     "settled before the kill: %s" % sorted({r["settled"] for r in records}))
streams = {(r["boot_id"], r["stream_epoch"], r["stream_nonce"]) for r in records}
need(len(streams) == 1 and records[0]["stream_epoch"] == "1", "streams %s" % sorted(streams))
need(not any(r["duplicate_record_id"] for r in records), "a record ID appears twice")
expected_first = 1
for r in sorted(records, key=lambda r: int(dec(r["first_sequence"]))):
    need(int(dec(r["first_sequence"])) == expected_first, "not contiguous at %s" % r["first_sequence"])
    expected_first = int(dec(r["last_sequence"])) + 1
BACKLOG
      } | python3 -I - "${work}" "${collector_id}" "${out}" >&2 || return 1
      return 0
    fi
    mv -- "${out}.next" "${out}.previous"
    sleep 1.1
  done
  echo "the audits never agreed twice in a row" >&2
  return 1
}

# A port with nothing listening: a socket bound but not listening refuses every connection, so no
# batch of the first run can be acknowledged. Its holder keeps the port until the receiver takes it.
python3 -I -c '
import signal, socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.bind(("127.0.0.1", 0))
open(sys.argv[1], "w").write(str(s.getsockname()[1]))
signal.pause()
' "${work}/c.port" &
holder_c=$!
pids+=("${holder_c}")
wait_for_file "${work}/c.port" 20 || fail "C: the port holder did not start"
port_c=$(<"${work}/c.port")

# The heartbeat interval is longer than the test and --hold-ms keeps the pipeline running without a
# stop record, so that nothing is appended to the spool once the replay is in it.
write_config "${work}/collector-c" "${port_c}" '"heartbeat_interval_ms":60000'
"${collector_bin}" --config "${work}/collector.json" --fixture "${fixture}" --repeat 3 \
  --hold-ms 120000 --ready-file "${work}/c1.ready" >"${work}/c1.out" 2>"${work}/c1.err" &
collector_c1=$!
pids+=("${collector_c1}")
wait_for_file "${work}/c1.ready" 20 || fail "C: the first collector did not start"
establish_backlog "${work}/collector-c" "${work}/c-backlog.json" 2>"${work}/c-backlog.why" ||
  fail "C: no backlog could be established: $(cat "${work}/c-backlog.why")"
kill -0 "${collector_c1}" 2>/dev/null || fail "C: the first collector ended before the kill"
kill -KILL "${collector_c1}"
wait_exit "${collector_c1}" 10
[[ ${exit_status} -eq 137 ]] || fail "C: the first collector should die of SIGKILL, got ${exit_status}"
audit_spool "${work}/collector-c" "${work}/c-after-kill.json" ||
  fail "C: the audit after the kill failed or reported findings: $(cat "${work}/c-after-kill.json.err")"
python3 -I "${frames_check}" --state-dir "${work}/collector-c" >"${work}/c-frames.json" ||
  fail "C: the keyless frame check reported findings"
ledger_end C1-backlog

ledger_begin C1-N2
# N2: a record tampered with after the kill (the last byte of the last segment, in its final
# frame's GCM tag) is reported unauthenticated and is not counted: the backlog step fails.
cp -Rp -- "${work}/collector-c" "${work}/collector-c-tampered"
last_segment=$(find "${work}/collector-c-tampered" -name 'segment-*.afs' | sort | tail -n 1)
python3 -I -c '
import sys
p = sys.argv[1]
data = bytearray(open(p, "rb").read())
data[-1] ^= 0x01
open(p, "wb").write(bytes(data))
' "${last_segment}"
status=0
audit_spool "${work}/collector-c-tampered" "${work}/c-tampered.json" || status=$?
[[ ${status} -eq 1 ]] || fail "C/N2: a tampered record must be an integrity finding (exit 1), got ${status}"
if establish_backlog "${work}/collector-c-tampered" "${work}/c-tampered-backlog.json" \
  2>"${work}/c-n2.why"; then
  fail "C/N2: a backlog was established from a tampered spool"
fi
check '
import json, sys
work = sys.argv[1]
backlog = json.load(open(work + "/c-backlog.json"))["records"]
tampered = json.load(open(work + "/c-tampered.json"))
assert len(tampered["records"]) == len(backlog) - 1, (len(tampered["records"]), len(backlog))
assert all(r in backlog for r in tampered["records"]), "a tampered audit reports a record not in B"
assert len(tampered["unauthenticated"]) == 1, tampered["unauthenticated"]
print("C/N2: the tampered record is reported unauthenticated and not counted (%d of %d records)"
      % (len(tampered["records"]), len(backlog)))
' "C/N2: the tampered spool was not reported as expected"
rm -rf -- "${work}/collector-c-tampered"
ledger_end C1-N2

ledger_begin C1-N3
# N3: an empty state directory: no backlog.
mkdir -m 0700 "${work}/collector-empty"
if establish_backlog "${work}/collector-empty" "${work}/c-empty.json" 2>"${work}/c-n3.why"; then
  fail "C/N3: a backlog was established from an empty state directory"
fi
echo "C/N3: an empty state directory gives no backlog ($(head -c 120 "${work}/c-n3.why"))"
ledger_end C1-N3

ledger_begin C1-recovery
# The receiver takes the reserved port; the restarted collector has nothing to emit (an empty
# fixture: its stream holds only its lifecycle records) and drains.
: >"${work}/empty.jsonl"
kill -TERM "${holder_c}"
wait_exit "${holder_c}" 10
start_receiver cr1 "${work}/receiver-c" "127.0.0.1:${port_c}"
receiver_c1=${receiver_pid}
"${collector_bin}" --config "${work}/collector.json" --fixture "${work}/empty.jsonl" \
  --drain-timeout-ms 60000 --summary "${work}/c2.json" >"${work}/c2.out" 2>"${work}/c2.err" ||
  fail "C: the restarted collector should drain (exit 0): $(<"${work}/c2.err")"
kill -TERM "${receiver_c1}"
wait_exit "${receiver_c1}" 30
[[ ${exit_status} -eq 0 ]] || fail "C: the receiver should stop cleanly, got ${exit_status}"
audit_spool "${work}/collector-c" "${work}/c-after-restart.json" ||
  fail "C: the audit after the restart failed or reported findings"
{ cat "${work}/prelude.py"; printf '%s\n' 'import json, sys
json.dump(receiver_log(sys.argv[1] + "/receiver-c", sys.argv[2]), open(sys.argv[3], "w"))'; } |
  python3 -I - "${work}" "${collector_id}" "${work}/c-log-1.json" || fail "C: the receiver log cannot be read"

# A third start, the receiver up again (a new instance on the same log), nothing to emit.
start_receiver cr2 "${work}/receiver-c" "127.0.0.1:${port_c}"
receiver_c2=${receiver_pid}
"${collector_bin}" --config "${work}/collector.json" --fixture "${work}/empty.jsonl" \
  --drain-timeout-ms 60000 --summary "${work}/c3.json" >"${work}/c3.out" 2>"${work}/c3.err" ||
  fail "C: the third collector run should drain (exit 0): $(<"${work}/c3.err")"
kill -TERM "${receiver_c2}"
wait_exit "${receiver_c2}" 30
[[ ${exit_status} -eq 0 ]] || fail "C: the second receiver instance should stop cleanly, got ${exit_status}"
{ cat "${work}/prelude.py"; printf '%s\n' 'import json, sys
json.dump(receiver_log(sys.argv[1] + "/receiver-c", sys.argv[2]), open(sys.argv[3], "w"))'; } |
  python3 -I - "${work}" "${collector_id}" "${work}/c-log-2.json" || fail "C: the receiver log cannot be read"

check '
import json, sys
work, collector, fixture_path = sys.argv[1], sys.argv[2], sys.argv[3]
B = json.load(open(work + "/c-backlog.json"))["records"]
after_kill = json.load(open(work + "/c-after-kill.json"))["records"]
frames = json.load(open(work + "/c-frames.json"))
c2, c3 = mock_summary(work + "/c2.json"), mock_summary(work + "/c3.json")
r1, r2 = json.load(open(work + "/cr1.json")), json.load(open(work + "/cr2.json"))
log1, log2 = json.load(open(work + "/c-log-1.json")), json.load(open(work + "/c-log-2.json"))
fixture = [json.loads(line) for line in open(fixture_path) if line.strip()]

# The backlog is unchanged by the kill, and the keyless reader counts as many frames.
assert after_kill == B, "the audit after the kill differs from the backlog"
assert frames["status"] == "ok" and frames["totals"]["frames"] == len(B), frames["totals"]
boot, nonce = B[0]["boot_id"], B[0]["stream_nonce"]
L = max(int(r["last_sequence"]) for r in B)

# Recovery: the next epoch, drained, nothing pending.
assert c2["stream_epoch"] == "2" and c2["drained"] and c2["sender"]["pending_records"] == 0, c2
assert c2["stream_nonce"] != nonce, "the restarted run reused the killed run nonce"

# Content equivalence: every batch of B is in the log once, with the same bytes (payload digest),
# and every record of B equals, field for field, the stored record with the same sequence.
by_id = {}
for entry in log1:
    assert entry["batch_id"] not in by_id, ("a batch stored twice", entry["batch_id"])
    by_id[entry["batch_id"]] = entry
stored_events = {}
for entry in log1:
    for event in entry["events"]:
        key = (entry["stream_epoch"], event["sequence"])
        assert key not in stored_events, ("a sequence stored twice", key)
        stored_events[key] = event
for record in B:
    entry = by_id.get(record["record_id"])
    assert entry is not None, ("a batch of B is not at the receiver", record["record_id"])
    assert entry["payload_sha256"] == record["payload_sha256"], ("other bytes", record["record_id"])
    batch = json.loads(bytes.fromhex(record["payload_hex"]))
    assert batch["batch_id"] == record["record_id"], record["record_id"]
    for event in batch["events"]:
        assert stored_events[("1", event["sequence"])] == event, ("a field differs", event["sequence"])

# Ordering: epoch 1 (sequences 1 to L, contiguous, as B) entirely before epoch 2 in the log.
epochs = [entry["stream_epoch"] for entry in log1]
assert set(epochs) == {"1", "2"} and epochs == sorted(epochs), epochs
epoch1 = [entry for entry in log1 if entry["stream_epoch"] == "1"]
assert len(epoch1) == len(B), (len(epoch1), len(B))
expected_first = 1
for entry in epoch1:
    assert int(entry["first_sequence"]) == expected_first, ("out of order", entry["first_sequence"])
    expected_first = int(entry["last_sequence"]) + 1
assert expected_first == L + 1, (expected_first, L)
assert c2["sender"]["sessions"] == 2, c2["sender"]

# Attribution: every epoch-1 batch carries B identity, nonce included; the receiver session that
# took them was the first, under B nonce; the data events match the fixture records they replay.
for entry in epoch1:
    assert (entry["collector_id"], entry["boot_id"], entry["stream_nonce"]) == (collector, boot, nonce), entry
    assert entry["loss_markers"] == [], ("a loss marker in the backlog", entry["first_sequence"])
sessions = r1["session_records"]["listed"]
assert r1["version"] == 2 and len(sessions) == 2, r1["session_records"]
assert (sessions[0]["stream_epoch"], sessions[0]["stream_nonce"]) == ("1", nonce), sessions[0]
assert sessions[0]["batches"]["accepted"] == len(B), sessions[0]
assert (sessions[1]["stream_epoch"], sessions[1]["stream_nonce"]) == ("2", c2["stream_nonce"]), sessions[1]
data = [stored_events[key] for key in sorted(stored_events, key=lambda k: int(k[1]))
        if key[0] == "1" and "event_type" in stored_events[key]]
assert len(data) == 3 * len(fixture), (len(data), len(fixture))  # --repeat 3, nothing lost
# The mock source replays the fixture --repeat times and shifts the start and monotonic times of
# each repetition by the cycle number times a period: the latest time in the fixture plus 1 s
# (mock/fault_plan.hpp, FaultPlan::repeat), so that process keys stay distinct.
def times(record):
    found = [int(record["monotonic_ns"]), int(record["process"]["start_time_ns"])]
    if record["parent"] is not None:
        found.append(int(record["parent"]["start_time_ns"]))
    return found
period = max(t for record in fixture for t in times(record)) + 1000000000
def replayed(source, cycle):
    expected = json.loads(json.dumps(source))
    offset = cycle * period
    expected["monotonic_ns"] = str(int(source["monotonic_ns"]) + offset)
    expected["process"]["start_time_ns"] = str(int(source["process"]["start_time_ns"]) + offset)
    if source["parent"] is not None and int(source["parent"]["start_time_ns"]) != 0:
        expected["parent"]["start_time_ns"] = str(int(source["parent"]["start_time_ns"]) + offset)
    return expected
for index, event in enumerate(data):
    cycle, position = divmod(index, len(fixture))
    expected = replayed(fixture[position], cycle)
    for field in ("event_type", "process", "parent", "cgroup_id", "exit_code", "monotonic_ns"):
        assert event[field] == expected[field], ("attribution differs from the fixture", field, index)

# Acknowledgment: every batch of B and of epoch 2 was acknowledged durably; nothing of epoch 1 or
# 2 is unsettled in the spool afterwards.
assert c2["sender"]["durable_acks"] == len(log1), (c2["sender"]["durable_acks"], len(log1))
after_restart = json.load(open(work + "/c-after-restart.json"))["records"]
assert not [r for r in after_restart if r["settled"] == "unsettled"], "unsettled records remain"

# Duplicate prevention: nothing duplicate; the third start sent nothing of epoch 1 or 2, and the
# receiver state of both is unchanged.
assert r1["batches"]["duplicate"] == 0 and c2["sender"]["duplicates"] == 0, (r1["batches"], c2["sender"])
assert c3["stream_epoch"] == "3" and c3["sender"]["sessions"] == 1, c3
assert c3["sender"]["duplicates"] == 0 and r2["batches"]["duplicate"] == 0, (c3["sender"], r2["batches"])
assert log2[:len(log1)] == log1, "the log of epochs 1 and 2 changed"
assert all(entry["stream_epoch"] == "3" for entry in log2[len(log1):]), "the third start sent an old batch"
assert [s["stream_epoch"] for s in r2["session_records"]["listed"]] == ["3"], r2["session_records"]
def state(r, epoch):
    return [s for s in r["stream_state"]["streams"]
            if s["collector_id"] == collector and s["boot_id"] == boot and s["stream_epoch"] == epoch]
for epoch in ("1", "2"):
    assert state(r2, epoch) == state(r1, epoch) and len(state(r1, epoch)) == 1, epoch
    assert state(r1, epoch)[0]["ranges"] == [], state(r1, epoch)
# The mapping of B: each spool record is one sealed batch; its payload holds the
# records of one contiguous sequence range of the killed stream, data events and lifecycle records
# numbered together. Printed one line per record, with the payload digest that the spool audit
# and the receiver log both computed, and the receiver log entry that holds the batch.
lifecycle_types = []
data_total = 0
ordered = sorted(B, key=lambda r: int(r["first_sequence"]))
for index, record in enumerate(ordered, start=1):
    batch = json.loads(bytes.fromhex(record["payload_hex"]))
    first, last = int(record["first_sequence"]), int(record["last_sequence"])
    sequences = [int(e["sequence"]) for e in batch["events"]]
    assert sequences == list(range(first, last + 1)), ("not contiguous inside the batch", record["record_id"])
    assert int(batch["count"]) == len(sequences) and batch["loss_markers"] == [], record["record_id"]
    kinds = [e["lifecycle_type"] for e in batch["events"] if "event_type" not in e]
    lifecycle_types += kinds
    data_total += len(sequences) - len(kinds)
    print("C1 map: spool record %d of %d = batch %s: sequences %d to %d, %d records (%d data events, "
          "%d lifecycle%s); payload SHA-256 %s... in the spool audit and in receiver log entry %d of %d"
          % (index, len(B), record["record_id"], first, last, len(sequences), len(sequences) - len(kinds),
             len(kinds), (": " + ", ".join(kinds)) if kinds else "", record["payload_sha256"][:16],
             log1.index(by_id[record["record_id"]]) + 1, len(log1)))
assert data_total + len(lifecycle_types) == L, (data_total, lifecycle_types, L)
assert data_total == 3 * len(fixture), (data_total, len(fixture))
print("C1 map: %d spool records = %d batches hold sequences 1 to %d: %d data events (%d fixture "
      "records, replayed 3 times) and %d lifecycle records (%s); no heartbeat (60 s interval), no "
      "loss marker, no sensor_stop (the collector was killed)"
      % (len(B), len(B), L, data_total, len(fixture), len(lifecycle_types), ", ".join(lifecycle_types)))
print("C: backlog of %d batch(es), sequences 1 to %d, established by two agreeing audits and "
      "unchanged by the kill; delivered once, byte for byte, in order, under the killed run nonce, "
      "before epoch 2; a third start sent nothing settled" % (len(B), L))
' "C: the persisted backlog was not recovered as expected"
ledger_end C1-recovery

ledger_begin C1-N1
# N1: with a receiver reachable during the first run, no backlog can be established: the records
# are settled (or gone) before two audits agree.
start_receiver cn1 "${work}/receiver-n1" 127.0.0.1:0
receiver_n1=${receiver_pid}
write_config "${work}/collector-n1" "${receiver_port}" '"heartbeat_interval_ms":60000'
"${collector_bin}" --config "${work}/collector.json" --fixture "${fixture}" --repeat 3 \
  --hold-ms 120000 --ready-file "${work}/n1.ready" >"${work}/n1.out" 2>"${work}/n1.err" &
collector_n1=$!
pids+=("${collector_n1}")
wait_for_file "${work}/n1.ready" 20 || fail "C/N1: the collector did not start"
n1_result=established
establish_backlog "${work}/collector-n1" "${work}/c-n1.json" 2>"${work}/c-n1.why" ||
  n1_result=refused
kill -KILL "${collector_n1}"
wait_exit "${collector_n1}" 10
kill -TERM "${receiver_n1}"
wait_exit "${receiver_n1}" 30
[[ ${n1_result} == refused ]] || fail "C/N1: a backlog was established with a receiver reachable"
echo "C/N1: with a receiver reachable no backlog is established ($(head -c 160 "${work}/c-n1.why"))"

ledger_end C1-N1
echo "collector_crash_test: PASS"
