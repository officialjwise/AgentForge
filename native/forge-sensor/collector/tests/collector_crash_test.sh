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
#
#   collector_crash_test.sh MOCK_COLLECTOR TEST_RECEIVER DEV_PKI FIXTURE
#
# Exit codes: 0 pass, 1 a check failed, 2 usage or environment error.
set -euo pipefail

if [[ $# -ne 4 ]]; then
  echo "usage: collector_crash_test.sh MOCK_COLLECTOR TEST_RECEIVER DEV_PKI FIXTURE" >&2
  exit 2
fi
collector_bin=$1
receiver_bin=$2
pki_bin=$3
fixture=$4
for tool in python3; do
  command -v "${tool}" >/dev/null || { echo "collector_crash_test: ${tool} is required" >&2; exit 2; }
done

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
trap cleanup EXIT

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

# write_config STATE_DIR PORT: a configuration 1.3 with the mock source and lifecycle events.
write_config() {
  cat >"${work}/collector.json" <<EOF
{"schema":"agentforge.sensor.config","schema_version":"1.3","config_version":"crash-test-1",
 "collector_id":"${collector_id}","profile":"development","source":{"kind":"mock"},
 "pipeline":{"lifecycle_events":true},
 "spool":{"directory":"$1"},
 "delivery":{"host":"127.0.0.1","port":$2,"server_name":"localhost",
  "ca_file":"${work}/pki/ca.crt","cert_file":"${work}/pki/collector-${collector_id}.crt",
  "key_file":"${work}/pki/collector-${collector_id}.key",
  "batch_max_events":8,"backoff_base_ms":20,"backoff_cap_ms":200}}
EOF
}

# check.py SCRIPT: runs a check over the JSON files of the work directory.
check() {
  python3 -I - "${work}" "${collector_id}" <<<"$1" || fail "$2"
}

# --- A: the receiver crashes between store and ACK ---------------------------------------------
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
c = json.load(open(work + "/ca.json"))
r = json.load(open(work + "/a2.json"))
streams = [s for s in r["stream_state"]["streams"] if s["collector_id"] == collector
           and s["boot_id"] == c["boot_id"] and int(s["stream_epoch"]) == c["stream_epoch"]]
assert len(streams) == 1, "the stream is not at the receiver"
held = streams[0]
assert int(held["highest_contiguous_sequence"]) == c["last_sequence"], (held, c["last_sequence"])
assert held["ranges"] == [], held["ranges"]
assert r["store"]["recovery"]["entries"] >= 3, r["store"]["recovery"]
assert r["store"]["recovery"]["duplicate_entries"] == 0, r["store"]["recovery"]
# The batch stored before the crash is settled by the new HELLO_ACK coverage, or resent and answered
# duplicate: either way the collector learns it is durable, and it is never stored twice.
settled = c["sender"]["settled_by_coverage"] + r["batches"]["duplicate"]
assert settled >= 1, (c["sender"], r["batches"])
assert c["loss"]["spool"] == 0 and c["loss"]["transport"] == 0, c["loss"]
print("A: stream epoch %d contiguous to %d at the receiver; after the crash %d batch(es) settled "
      "by HELLO_ACK coverage and %d answered duplicate; none stored twice"
      % (c["stream_epoch"], c["last_sequence"], c["sender"]["settled_by_coverage"],
         r["batches"]["duplicate"]))
' "A: the stream is not whole at the receiver"

# --- B: the collector is killed during a run, then restarted -----------------------------------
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
c = json.load(open(work + "/b2.json"))
r = json.load(open(work + "/b.json"))
mine = {int(s["stream_epoch"]): s for s in r["stream_state"]["streams"]
        if s["collector_id"] == collector and s["boot_id"] == c["boot_id"]}
assert c["stream_epoch"] == 2, "the restart must take the next epoch, got %d" % c["stream_epoch"]
assert set(mine) == {1, 2}, sorted(mine)
killed, restarted = mine[1], mine[2]
assert killed["ranges"] == [], killed["ranges"]
assert killed["highest_contiguous_sequence"] is not None, killed
assert int(restarted["highest_contiguous_sequence"]) == c["last_sequence"], (restarted, c)
assert restarted["ranges"] == [], restarted["ranges"]
assert r["store"]["recovery"]["duplicate_entries"] == 0, r["store"]["recovery"]
assert c["sender"]["pending_records"] == 0, c["sender"]
print("B: killed run (epoch 1) contiguous from 1 to %s at the receiver, no hole; restarted run "
      "(epoch 2) complete to %d" % (killed["highest_contiguous_sequence"], c["last_sequence"]))
' "B: the streams are not as expected at the receiver"

echo "collector_crash_test: PASS"
