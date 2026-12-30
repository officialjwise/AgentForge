#!/usr/bin/env bash
# Tests of one capacity step from end to end: the real run-file-net.sh, workload-file-net.sh,
# control-file-net.sh, delivery-lib.sh, capacity-measures.py and jq programs, in a pseudo-terminal,
# with stand-ins for everything that needs the lab: sudo, setpriv, systemd-run, bpftool, the loader,
# the load generator, the receiver and its tools. /proc, the cgroup file system and /run/user are
# directories of the test. What it shows is the script's wiring: that every measure of the step
# reaches capacity-step.json, and that a fault of a measure is seen. It measures nothing.
# Portable: bash 3.2 or later, jq and python3. Run: bash native/forge-sensor/tests/lab/capacity-step.test.sh
#
# Scenarios: 1 a good I1 step; 2 a good I2 step; 3 an event of the control's or of any other cgroup,
# and a control in the workload's cgroup, fail the step; 4 a slow control, one that never starts, a
# missing time file and a missing reading leave an incomplete record; 5 with --compress-events both
# forms leave a checked compressed file and the same figures, and a fault of it is seen; 6 a lack of
# space before the run, before the load, in the load and in the export stops the step, which keeps
# what was written.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/capacity-step-test.XXXXXX")"
work="$(cd -- "$work" && pwd -P)"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init capacity-step.test.sh 1 2 3 4 5 6
passed=0
failed=0
check() { # check <name> <jq condition> <file>
  if jq -e "$2" "$3" >/dev/null 2>&1; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    ledger_failed 1
    echo "FAIL: $1" >&2
    cat -- "$work/case/log" >&2
  fi
}

# The real files, with the three system directories moved into the test's.
lab="$work/repo/native/forge-sensor/tests/lab"
mkdir -p "$lab/expectations" "$work/bin" "$work/proc/self" "$work/cgroup"
cp "$here"/*.sh "$here"/*.jq "$here"/*.py "$lab/"
cp "$here/expectations/file-net.json" "$lab/expectations/"
mkdir -p "$work/run-user/$(id -u)"
for file in run-file-net.sh workload-file-net.sh control-file-net.sh; do
  sed -e "s#/proc/#$work/proc/#g" -e "s#/sys/fs/cgroup#$work/cgroup#g" -e "s#/run/user/#$work/run-user/#g" \
    "$here/$file" >"$lab/$file"
done
sed "s#default=\"/proc\"#default=\"$work/proc\"#" "$here/capacity-measures.py" >"$lab/capacity-measures.py"
echo "MemAvailable: 1000000 kB" >"$work/proc/meminfo"

# Stand-ins: small commands first.
stand_in() { cat >"$work/bin/$1" && chmod +x "$work/bin/$1"; }
# sudo and setpriv: the command after the first "--".
for name in sudo setpriv; do
  stand_in "$name" <<'STUB'
#!/usr/bin/env bash
while [[ "$1" != -- ]]; do shift; done
shift
exec "$@"
STUB
done
stand_in systemd-run <<'STUB'
#!/usr/bin/env bash
# A transient scope: a cgroup directory of the unit's name, shown in the made-up /proc/self/cgroup.
while [[ "$1" != -- ]]; do
  case "$1" in --unit=*) unit="${1#--unit=}" ;; esac
  shift
done
shift
case "$STEP_RULE:$unit" in
  control_refused*:*-control) echo "Failed to start transient scope unit" >&2; exit 1 ;;
  control_same_cgroup*:*-control) unit="${unit%-control}" ;;
esac
mkdir -p "$STEP_WORK/cgroup/$unit.scope"
echo $$ >"$STEP_WORK/cgroup/$unit.scope/pid"
echo "0::/$unit.scope" >"$STEP_WORK/proc/self/cgroup"
previous=""
for argument in "$@"; do
  [[ "$previous" != --argv-marker ]] || echo "$argument" >"$STEP_WORK/case/argv-marker"
  previous="$argument"
done
exec "$@"
STUB
# systemctl --user kill --signal=TERM UNIT.scope: the scope's first process and its children.
stand_in systemctl <<'STUB'
#!/usr/bin/env bash
[[ "$*" == "--user kill --signal=TERM af-lab-"*.scope ]] || exit 1
pid="$(cat "$STEP_WORK/cgroup/${!#}/pid")"
echo "$*" >>"$STEP_WORK/case/systemctl"
pkill -TERM -P "$pid"
kill -TERM "$pid"
STUB
# shellcheck disable=SC2016 # the stand-in expands it
printf '#!/bin/sh\necho Avail\necho "${STEP_FREE:-1000000000000000}"\n' | stand_in df
printf '#!/bin/sh\necho "[]"\n' | stand_in bpftool
printf '#!/bin/sh\nexit 0\n' | stand_in free
# shellcheck disable=SC2016 # the stand-in expands it
printf '#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo aarch64 ;; *) echo 6.8.0-test ;; esac\n' | stand_in uname
printf '#!/bin/sh\nexec python3 -c "import os, sys; print(os.stat(sys.argv[-1]).st_ino)" "$@"\n' | stand_in stat

# shellcheck disable=SC2016 # the stand-in expands it
printf '#!/bin/sh\ncase "$*" in *rev-parse*) echo 0123abcd ;; esac\n' | stand_in git

# The programs of the build, one Python file under each name.
sensor="$work/build/native/forge-sensor"
mkdir -p "$sensor/linux" "$sensor/receiver" "$sensor/tls"
cat >"$work/programs.py" <<'PROGRAMS'
import importlib.util
import json
import os
import pathlib
import shutil
import signal
import sys
import time

work = pathlib.Path(os.environ["STEP_WORK"])
rule = os.environ.get("STEP_RULE", "")
spec = importlib.util.spec_from_file_location("fixture", work / "repo/native/forge-sensor/tests/lab/capacity_step_fixture.py")
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
program, arguments = sys.argv[1], sys.argv[2:]
clock = lambda: time.clock_gettime_ns(time.CLOCK_MONOTONIC)


def option(name):
    return arguments[arguments.index(name) + 1] if name in arguments else None


def process(names):
    """This process in the made-up /proc, with one thread per name."""
    pid = os.getpid()
    def stat(tid, name):
        return f"{tid} ({name}) S" + " 0" * 18 + f" {1000 + pid} 0\n"
    for number, name in enumerate(names):
        task = work / f"proc/{pid}/task/{pid + number}"
        task.mkdir(parents=True)
        (task / "stat").write_text(stat(pid + number, name))
        (task / "schedstat").write_text("1000 0 0\n")
    (work / f"proc/{pid}/stat").write_text(stat(pid, names[0]))
    (work / f"proc/{pid}/status").write_text("VmHWM: 10 kB\nVmRSS: 9 kB\n")


def wait_for(number):
    stopped = []
    signal.signal(number, lambda *_: stopped.append(True))
    return lambda: [time.sleep(0.02) for _ in iter(lambda: bool(stopped), True)]


def key(path, name):
    return dict(line.split("=", 1) for line in path.read_text().splitlines())[name]


if program == "af_lab_workload":
    start = clock()
    if "--print-policy" in arguments:
        print('{"policy_version": "test"}')
    elif "--control-opens" in arguments:
        pathlib.Path(option("--started-file")).touch()
        while not os.path.exists(option("--stop-file")):
            time.sleep(0.02)
        done = 20 if rule == "control_slow" else 30
        print(json.dumps(fixture.control_record(start, clock(), operations=done)))
        sys.exit(3 if rule == "control_same_cgroup_failed" else 0)
    else:
        time.sleep(30 if rule == "low_in_load" else 0.2)
        print(json.dumps(fixture.load_record(start, clock())))
elif program == "forge_sensor_smoke":
    configuration = "I2" if option("--delivery-config") else "I1"
    if configuration == "I2":
        json.loads(pathlib.Path(option("--delivery-config")).read_text())
    run_dir = pathlib.Path(option("--summary-out")).parent
    if rule != "no_reading":
        process(["forge_sensor_sm", "producer", "consumer"]
                + (["sender", "bridge"] if configuration == "I2" else []))
    stopped = wait_for(signal.SIGINT)
    pathlib.Path(option("--ready-file")).write_text(f"pid={os.getpid()}\n")
    if rule == "low_in_load":
        time.sleep(1)
        (run_dir / "space.low").write_text("{}\n")
    stopped()
    if rule.startswith("low_") and not (run_dir / "capacity-workload.json").exists():
        sys.exit(0)
    cgroup = key(run_dir / "workload.pre", "cgroup_id")
    events = fixture.events(cgroup)
    if rule == "control_event":
        events[7]["cgroup_id"] = key(run_dir / "control.pre", "cgroup_id")
    if rule in ("other_event", "control_refused_event"):
        events[7]["cgroup_id"] = "1"
    if rule == "marker":
        events[7]["path"] = (work / "case/argv-marker").read_text().strip()
    if configuration == "I1":
        if rule == "event_missing":
            events.pop()
        pathlib.Path(option("--events-out")).write_text(fixture.json_lines(events))
    else:
        (run_dir / "delivery/stored.ndjson").write_text(fixture.json_lines(events))
        load_start = int(json.loads((run_dir / "capacity-workload.json").read_text())["start"]["monotonic_ns"])
        if rule != "no_times":
            pathlib.Path(option("--latency-out")).write_text(fixture.json_lines(fixture.latency(load_start)))
    pathlib.Path(option("--health-out")).write_text(fixture.json_lines(fixture.health(configuration)))
    pathlib.Path(option("--summary-out")).write_text(json.dumps(fixture.summary(configuration, clock())))
elif program == "forge-dev-pki":
    pki = pathlib.Path(option("--out"))
    pki.mkdir()
    (pki / f"collector-{option('--collector')}.crt").write_text(f"certificate {os.getpid()} {clock()}\n")
elif program == "forge-sensor-test-receiver":
    process(["forge-sensor-te"])
    stopped = wait_for(signal.SIGTERM)
    pathlib.Path(option("--port-file")).write_text("40000\n")
    stopped()
    pathlib.Path(option("--summary")).write_text(json.dumps(fixture.receiver_summary()))
elif program == "forge-sensor-receiver-export":
    # As the real program: X.tmp, opened for writing, then renamed to X.
    stored = (pathlib.Path(option("--state-dir")).parent / "stored.ndjson").read_bytes()
    with open(option("--events-out") + ".tmp", "wb") as out:
        if rule == "low_in_export":
            (pathlib.Path(option("--events-out")).parent / "space.low").write_text("{}\n")
            time.sleep(30)
        out.write(stored if rule != "export_short" else b"".join(stored.splitlines(True)[:-1]))
    if rule == "export_reader_killed":
        os.kill(os.getppid(), signal.SIGKILL)
        sys.exit(0)
    if rule == "export_fails":
        sys.exit(4)
    os.rename(option("--events-out") + ".tmp", option("--events-out"))
    pathlib.Path(option("--lifecycle-out")).write_text(fixture.json_lines(fixture.lifecycle_records()))
    pathlib.Path(option("--report-out")).write_text(json.dumps(fixture.export_report()))
PROGRAMS
for file in linux/forge_sensor_smoke linux/af_lab_workload forge_sensor_lab_check \
  receiver/forge-sensor-test-receiver receiver/forge-sensor-receiver-export tls/forge-dev-pki; do
  printf '#!/bin/sh\nexec python3 -I "%s" "%s" "$@"\n' "$work/programs.py" "${file##*/}" >"$sensor/$file"
  chmod +x "$sensor/$file"
done

# step <configuration> <rule> [option ...]: runs one step; $step_status and $step_dir say how it ended and
# where, $record gets its exit status, its record, its class and
# the pilot's reasons for calling it invalid.
record="$work/case/record.json"
step() {
  local configuration="$1" rule="$2" status=0 run_dir class
  shift 2
  local arguments=(--confirm-host "$(hostname)" --mode file-net-capacity --rate 100 --seconds 1
    --ring-bytes 4194304 --build-dir "$work/build" "$@")
  [[ "$configuration" == I1 ]] || arguments+=(--delivery)
  rm -rf -- "$work/case"
  mkdir -p "$work/case"
  HOME="$work/case" STEP_WORK="$work" STEP_RULE="$rule" PATH="$work/bin:$PATH" \
    python3 "$here/capacity-driver-pty.py" --log "$work/case/log" -- \
    bash "$lab/run-file-net.sh" "${arguments[@]}" || status=$?
  run_dir="$(sed -n 's/^\[harness\] run directory: //p' "$work/case/log" | tr -d '\r')"
  step_status=$status
  step_dir=$run_dir
  if [[ ! -s "$run_dir/capacity-step.json" ]]; then
    echo '{}' >"$record"
    return 0
  fi
  class="$(jq -c -f "$here/capacity-classify.jq" "$run_dir/capacity-step.json")" || class=null
  jq -n --slurpfile step "$run_dir/capacity-step.json" --argjson classification "$class" \
    --argjson pacing '{"met": true}' --argjson asked \
    "{\"rate\": 100, \"configuration\": \"$configuration\", \"seconds\": 1, \"ring_bytes\": 4194304}" \
    "\$step[0] as \$step | {exit: $status, step: \$step, class: \$classification.class, reasons: ($(cat "$here/capacity-pilot-reasons.jq")
    )}" >"$record" || echo '{}' >"$record"
}

good='.exit == 0 and .step.schema_version == "1.6" and .class == "loss_free" and .reasons == []
  and .step.measure_faults == [] and .step.control.complete and .step.control.exit == 0
  and .step.control.events_from_control_cgroup == 0 and .step.control.events_outside_workload_cgroup == 0
  and .step.queue_policy == "drop_newest" and .step.health_figures.rates.kernel_numbered.skipped_leading == 1
  and (.step.window | length == 5 and all(.monotonic_ns != null and .utc != null))'

ledger_begin 1
step I1 ""
check "I1: a good step" "$good" "$record"
check "I1: threads of the loader, no receiver, no delivery" \
  '[.step.loader_cpu.threads[].role] == ["main", "producer", "consumer"] and .step.receiver_cpu == null
   and (.step | has("delivery") | not)' "$record"
ledger_end 1

ledger_begin 2
step I2 ""
check "I2: a good step" "$good" "$record"
check "I2: threads of the loader and of the receiver" \
  '([.step.loader_cpu.threads[].role] | sort) == ["bridge", "consumer", "main", "producer", "sender"]
   and (.step.receiver_cpu.threads | length) == 1' "$record"
check "I2: the latencies" '.step.delivery.latency | .complete and .send_to_ack.samples == 2
  and .send_to_ack.p50 == 2000000 and .append_to_ack.max == 9000000' "$record"
check "I2: a fresh collector and receiver, beside the delivery's own counts" \
  '.step.delivery | (.collector_certificate_sha256 | length) == 64 and .receiver_recovered_entries == 0
   and .first_sequence == "1" and .receiver_events == "100" and .drained == true' "$record"
digest="$(jq -r .step.delivery.collector_certificate_sha256 "$record")"
cp -- "$record" "$work/first.json"
step I2 ""
# The final record of a series (pilot-final.py) reads this step's fields by their names.
python3 -I - "$here/pilot-final.py" "$work/first.json" "$record" >"$work/final-row.json" <<'FINAL'
import importlib.util
import json
import sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("pilot_final", sys.argv[1])
final = importlib.util.module_from_spec(spec)
spec.loader.exec_module(final)
steps = [json.load(open(path))["step"] for path in sys.argv[2:]]
row = final.row_record({**steps[1], "result": "valid", "classification": {}}, [], [])
row["window_read"] = [reason for reason in row["host_limited_reasons"] if reason["what"] == "window"] == []
row["not_fresh"] = final.not_fresh(steps)
json.dump(row, sys.stdout)
FINAL
check "I2: the final record finds every figure of a step" \
  '.window_read and .throughput_per_second > 0 and .loader_cpu_ns != null and .receiver_cpu_ns != null
   and .control_share == 1 and .latency.send_to_ack.p50 == 2000000 and .latency.append_to_ack.p95 != null
   and .queue_high_watermark != null and .time_at_capacity_ms != null and (.losses | length) > 15
   and .not_fresh == ["stream nonce"]' "$work/final-row.json"
check "I2: another step has another certificate" \
  "(.step.delivery.collector_certificate_sha256 | length == 64 and . != \"$digest\")" "$record"
ledger_end 2

ledger_begin 3
step I1 control_event
check "I1: an event of the control's cgroup fails the step" \
  '.exit == 1 and .step.control.events_from_control_cgroup == 1' "$record"
step I2 control_event
check "I2: an event of the control's cgroup fails the step" \
  '.exit == 1 and .step.control.events_from_control_cgroup == 1' "$record"
for configuration in I1 I2; do
  step "$configuration" other_event
  check "$configuration: an event of a third cgroup fails the step" \
    '.exit == 1 and .step.control.events_from_control_cgroup == 0
     and .step.control.events_outside_workload_cgroup == 1' "$record"
done
for rule in control_same_cgroup:0 control_same_cgroup_failed:3; do
  step I1 "${rule%:*}"
  check "a control in the workload's own cgroup fails the step (its exit: ${rule#*:})" \
    ".exit == 1 and .step.control.cgroup_id != null and .step.control.events_from_control_cgroup == null
     and .step.control.events_outside_workload_cgroup == 0 and .step.control.exit == ${rule#*:}" "$record"
done
step I1 control_refused_event
check "a control that never starts does not excuse an event outside the workload's cgroup" \
  '.exit == 1 and .step.control.cgroup_id == null
   and .step.control.events_outside_workload_cgroup == 1' "$record"
ledger_end 3

ledger_begin 4
step I1 control_slow
check "a control with two thirds of its pairs: the harness passes, the repetition is invalid" \
  '.exit == 0 and .reasons == ["control_incomplete"]' "$record"
step I1 control_refused
check "a control that never starts: the harness passes, the repetition is invalid" \
  '.exit == 0 and .reasons == ["control_incomplete"] and .step.control.cgroup_id == null
   and .step.control.events_outside_workload_cgroup == 0' "$record"
step I2 no_times
check "no delivery times: invalid" '.exit == 0 and .reasons == ["latency_incomplete"]' "$record"
step I1 no_reading
check "no reading of the threads: invalid" '.exit == 0 and .reasons == ["measures_incomplete"]' "$record"
ledger_end 4

ledger_begin 5
for configuration in I1 I2; do
  step "$configuration" "" --compress-events
  check "$configuration, compressed: a good step" "${good/1.6/1.7}" "$record"
  source_name=pack
  [[ "$configuration" == I1 ]] || source_name="export"
  check "$configuration, compressed: the event file and the space are in the record" \
    ".step.event_file.complete and .step.event_file.source == \"$source_name\" and .step.event_file.lines == 100
     and (.step.event_file.sha256 | length) == 64 and .step.space.samples >= 2
     and .step.space.min_free_bytes == 2147483648" "$record"
  jq -n --arg files "$(ls "$step_dir")" --arg digest \
    "$(python3 -I -c 'import gzip, hashlib, sys; print(hashlib.sha256(gzip.open(sys.argv[1]).read()).hexdigest())' "$step_dir/events.ndjson.gz")" \
    --argjson stores "$(find "$step_dir" -name receiver -o -name spool | wc -l)" \
    '{files: ($files | split("\n")), $digest, $stores}' >"$work/files.json"
  check "$configuration, compressed: the files; the original stays in I1 and never exists in I2" \
    ".digest == \"$(jq -r .step.event_file.sha256 "$record")\" and .stores == 0
     and (.files | index(\"events.ndjson\")) $([[ "$configuration" == I1 ]] && echo '!=' || echo '==') null
     and (.files | index(\"events.ndjson.tmp\")) == null" "$work/files.json"
done
step I1 "" --compress-events
grep -q 'events by contract and operation, from the compressed file' "$step_dir/run-summary.txt" &&
  grep -q '^100 agentforge.sensor.file_event open$' "$step_dir/run-summary.txt" && listed=true || listed=false
check "the summary counts the events by kind" "$listed" "$record"
for configuration in I1 I2; do
  for rule in control_event other_event marker; do
    step "$configuration" "$rule" --compress-events
    check "$configuration, compressed: $rule fails the step" '.exit == 1' "$record"
  done
  step "$configuration" marker
  check "$configuration: a marker fails the step as well" '.exit == 1' "$record"
done
step I1 event_missing --compress-events
check "I1: a file with fewer events than the loader wrote is invalid" \
  '.exit == 0 and .reasons == ["measures_incomplete"]
   and .step.measure_faults == ["event_file: 99 lines, expected 100"]' "$record"
for rule in export_fails export_short export_reader_killed; do
  step I2 "$rule" --compress-events
  check "I2: $rule: the step fails, no compressed file, the receiver's log is kept" \
    ".exit == 1 and .step.event_file.complete != true and $([[ ! -e "$step_dir/events.ndjson.gz" && \
      -d "$step_dir/delivery/receiver" && ! -e "$step_dir/delivery/pki" &&
      -z "$(find "$step_dir" -type p)" ]] && echo true || echo false)" "$record"
done
bash -c 'exec -a forge-sensor-receiver-export sleep 60' &
left_behind=$!
step I1 "" --compress-events
check "an export program of an earlier run is still there: refused, it is named and stays" \
  "$([[ "$step_status" -eq 2 && -z "$step_dir" ]] && grep -q "still there (process $left_behind " "$work/case/log" &&
    kill -0 "$left_behind" && echo true || echo false)" "$record"
kill "$left_behind"
wait "$left_behind" 2>/dev/null || true
ledger_end 5

ledger_begin 6
# stopped <name> <path that must be there> <path that must not>: the step ended with exit 3.
stopped() {
  local held=false
  [[ "$step_status" -eq 3 && -e "$step_dir/$2" && ! -e "$step_dir/$3" && ! -e "$step_dir/capacity-step.json" &&
    ! -e "$step_dir/delivery/pki" ]] && grep -q 'result=STOPPED (disk)' "$step_dir/run-summary.txt" && held=true
  check "$1" "$held" "$record"
}
STEP_FREE=2281832625 step I1 "" --compress-events
check "one byte too little before the run: refused, nothing written" \
  "$([[ "$step_status" -eq 2 && -z "$step_dir" ]] && echo true || echo false)" "$record"
STEP_FREE=2281832626 step I1 "" --compress-events
check "exactly enough room: it runs" '.exit == 0' "$record"
step I2 low_before_load --compress-events --min-free-bytes 900000000000000
stopped "low before the load: the load never starts" space.low capacity-workload.json
step I1 low_in_load --compress-events
stopped "low in the load: stopped" space.low capacity-workload.json
check "low in the load: the load itself was stopped" \
  "$([[ -s "$work/case/systemctl" ]] && echo true || echo false)" "$record"
step I2 low_in_export --compress-events
stopped "low in the export: stopped, the receiver's log is kept" delivery/receiver events.ndjson.gz
ledger_end 6

printf 'capacity-step tests: %d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
