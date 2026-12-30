#!/usr/bin/env bash
# Phase 1C live lab run: ForgeSensor file and network metadata against a known synthetic
# workload (af_lab_workload: file system calls in one synthetic directory and loopback TCP
# connections it opens itself). With --delivery (file-net mode, and file-net-capacity with JSON
# for configuration I2 of the capacity methodology), the Phase 1D end-to-end run:
# the loader sends its events and lifecycle records through the encrypted spool and the sender
# over TLS 1.3 to a test receiver this script starts, and the events the checker judges are what
# the receiver stored (see run-exec-exit-smoke.sh and delivery-lib.sh).
#
# Runs on agentforge-lab only, as the non-root lab user, in an interactive terminal
# (ssh -t agentforge-lab ...). It does all setup without privileges and elevates exactly two
# things, each printed in full before sudo asks for the password:
#   1. the loader: forge_sensor_smoke under setpriv with CAP_BPF and CAP_PERFMON only, running as
#      the lab user (never root, never CAP_SYS_ADMIN);
#   2. read-only detach checks: bpftool prog/link/map show, before and after the run.
# The password is typed by the owner at sudo's own prompt; this script never reads or stores it.
#
# Modes:
#   file-net           every step of the workload's manifest is reported with the process key of
#                      the workload, the redaction policy is applied (verbatim, prefix only,
#                      dropped, redacted), nothing is lost, and the same workload run outside the
#                      allowlisted cgroup is not observed. Keeps a bounded raw record capture.
#   file-net-overflow  4 KiB ring buffer, consumer paused 5 s: loss is counted and reconciled
#   file-net-timing    indicative cost of the file hooks: the time of 20000 open and close calls
#                      of one synthetic file without the sensor, with the sensor attached but
#                      outside the allowlisted cgroup, and inside it. No pass threshold on the
#                      times; the run passes when the counters reconcile and everything detaches
#   file-net-capacity  one delivery-capacity step (Phase 1D, DC-SEN-023): open and close pairs of
#                      one synthetic file paced at --rate per second for --seconds, or one
#                      unpaced burst of --burst-opens, with --ring-bytes (256 KiB default, 1 MiB
#                      or 4 MiB only, DEC-1D-08) and --format json or pretty (pretty is written to
#                      a file in the run directory, not a terminal). Records offered, delivered,
#                      lost in the kernel and in the queue, and the loader's CPU per thread in
#                      capacity-step.json. During the load a slow control (10 open and close pairs
#                      per second) runs in a cgroup of its own, outside the allowlist: one of its
#                      events in the output fails the run. The step's further measures are in
#                      capacity-measures.py. Measurement only: it changes no default. The run
#                      passes when the counters reconcile and everything detaches; loss is a
#                      result, not a failure. With --compress-events (JSON) the events are kept as
#                      events.ndjson.gz (event-file.py): in I2 the export is compressed while it is
#                      written, in I1 the file is compressed after the run and stays beside its copy.
#                      The step then starts only with room for its largest size plus --min-free-bytes
#                      (2 GiB), reads the free space once a second to its end, and stops when it falls
#                      below that: exit 3, everything written so far kept. The drain is not cut off:
#                      it adds at most the collector's 64 MiB spool to the receiver's log.
#                      With --no-event-file (JSON, no delivery, no burst; configuration "I1-null") the
#                      loader writes its events to /dev/null: what was captured is known by the counters
#                      alone, never pooled with I1. That the control stayed apart is then shown by the
#                      kernel's counters. --max-collector-bytes is the test receiver's limit for its log;
#                      it and what the receiver refused at it are in the step record. The cause test
#                      (cause-test.py): --calculation times the same small calculation once a second during
#                      the load; --idle-loop also keeps every processor awake with a loop that runs only
#                      when its neighbours want nothing. Both run outside the workload's cgroup. For
#                      either, start this script in a scope: systemd-run --user --scope -p CPUWeight=100
#                      (run-baseline.py does); elsewhere the step's record is not valid
#
# No file content, network payload, argument, environment variable or credential is collected:
# five random markers (argv, environment, file name, file content, TCP payload) are planted by
# the workload and must appear in no sensor output.
#
# Outputs go to ~/agentforge-lab-runs/<utc>-<mode>[-delivery]/ (outside the repository). With
# --delivery the development PKI, the spool and the receiver's log are removed after the export;
# the exported files, summaries and reports stay. The synthetic
# directories live under /run/user/<uid>/ and are removed when the script ends. Nothing is
# uploaded anywhere.
#
# Exit codes: 0 the run met every check for its mode; 1 a check failed; 2 usage or environment
# refusal; 3 stopped for lack of space (--compress-events).
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../../../.." && pwd)"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname>
          [--mode file-net|file-net-overflow|file-net-timing|file-net-capacity] [--delivery]
          [--duration <5..600 seconds>] [--expect <expectations.json>] [--build-dir <dir>]
          capacity mode: (--rate <1..1000000> --seconds <1..60> | --burst-opens <1..100000>)
          [--ring-bytes 262144|1048576|4194304] [--format json|pretty]
          [--compress-events | --no-event-file] [--min-free-bytes <bytes>]
          [--max-collector-bytes <bytes>, with --delivery]
          [--calculation <rounds> [--idle-loop], the cause test]
USAGE
}

confirm_host=""
mode="file-net"
duration=30
expect="$here/expectations/file-net.json"
build_dir="$repo/build/linux-integration"
rate=0
seconds=0
burst_opens=0
ring_bytes=262144
format=json
delivery=0
compress_events=0
no_event_file=0
max_collector_bytes=""
calculation=0
idle_loop=0
min_free_bytes=2147483648
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host | --mode | --duration | --expect | --build-dir | --rate | --seconds | \
      --burst-opens | --ring-bytes | --format | --min-free-bytes | --max-collector-bytes | \
      --calculation)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      case "$1" in
        --confirm-host) confirm_host="$2" ;;
        --mode) mode="$2" ;;
        --duration) duration="$2" ;;
        --expect) expect="$2" ;;
        --build-dir) build_dir="$2" ;;
        --rate) rate="$2" ;;
        --seconds) seconds="$2" ;;
        --burst-opens) burst_opens="$2" ;;
        --ring-bytes) ring_bytes="$2" ;;
        --format) format="$2" ;;
        --min-free-bytes) min_free_bytes="$2" ;;
        --max-collector-bytes) max_collector_bytes="$2" ;;
        --calculation) calculation="$2" ;;
      esac
      shift 2
      ;;
    --delivery) delivery=1; shift ;;
    --compress-events) compress_events=1; shift ;;
    --no-event-file) no_event_file=1; shift ;;
    --idle-loop) idle_loop=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done

refuse() {
  echo "run-file-net: refusing: $*" >&2
  exit 2
}

[[ "$(uname -s)" == "Linux" ]] || refuse "not Linux; run it inside agentforge-lab"
[[ -n "$confirm_host" && "$confirm_host" == "$(hostname)" ]] ||
  refuse "--confirm-host must equal this machine's hostname"
[[ "$(id -u)" -ne 0 ]] || refuse "run as the non-root lab user; only the loader is elevated"
[[ -t 0 ]] || refuse "needs an interactive terminal for sudo (use ssh -t)"
case "$mode" in
  file-net | file-net-overflow | file-net-timing | file-net-capacity) ;;
  *) usage; exit 2 ;;
esac
[[ $delivery -eq 0 || "$mode" == file-net || "$mode" == file-net-capacity ]] ||
  refuse "--delivery runs the file-net and file-net-capacity modes only"
if [[ "$mode" == "file-net-capacity" ]]; then
  [[ "$rate" =~ ^[0-9]{1,7}$ && "$seconds" =~ ^[0-9]{1,2}$ && "$burst_opens" =~ ^[0-9]{1,6}$ ]] ||
    refuse "--rate, --seconds and --burst-opens are numbers"
  if [[ "$burst_opens" -gt 0 ]]; then
    [[ "$rate" -eq 0 && "$seconds" -eq 0 && "$burst_opens" -le 100000 ]] ||
      refuse "--burst-opens (1 to 100000) excludes --rate and --seconds"
  else
    [[ "$rate" -ge 1 && "$rate" -le 1000000 && "$seconds" -ge 1 && "$seconds" -le 60 ]] ||
      refuse "capacity mode needs --rate 1..1000000 and --seconds 1..60, or --burst-opens"
  fi
  # Ring sizes approved for measurement (DEC-1D-08); the default stays 256 KiB.
  case "$ring_bytes" in
    262144 | 1048576 | 4194304) ;;
    *) refuse "--ring-bytes must be 262144, 1048576 or 4194304 (DEC-1D-08)" ;;
  esac
  case "$format" in
    json | pretty) ;;
    *) refuse "--format must be json or pretty" ;;
  esac
  # Delivery sends the events to the spool, not to a pretty stream (configuration I2).
  [[ $delivery -eq 0 || "$format" == json ]] || refuse "--delivery in file-net-capacity needs --format json"
  # The loader must outlive the paced workload.
  [[ "$duration" -ge $((seconds + 20)) ]] || duration=$((seconds + 20))
elif [[ "$rate" -ne 0 || "$seconds" -ne 0 || "$burst_opens" -ne 0 || "$ring_bytes" -ne 262144 ||
  "$format" != json ]]; then
  refuse "--rate, --seconds, --burst-opens, --ring-bytes and --format are for file-net-capacity"
fi
if [[ "$compress_events" -eq 1 || "$no_event_file" -eq 1 ]]; then
  [[ "$mode" == file-net-capacity && "$format" == json ]] ||
    refuse "--compress-events and --no-event-file are for file-net-capacity with --format json"
fi
[[ "$calculation" =~ ^(0|[1-9][0-9]{0,8})$ ]] || refuse "--calculation must be a number of rounds"
if [[ "$calculation" -gt 0 || "$idle_loop" -eq 1 ]]; then
  [[ "$calculation" -gt 0 && "$compress_events" -eq 1 && "$burst_opens" -eq 0 ]] ||
    refuse "--idle-loop needs --calculation, and that a paced step with --compress-events"
fi
if [[ "$no_event_file" -eq 1 ]]; then
  [[ $delivery -eq 0 && "$compress_events" -eq 0 && "$burst_opens" -eq 0 ]] ||
    refuse "--no-event-file excludes --delivery, --compress-events and --burst-opens"
fi
# Both forms of the baseline: the space is watched and the step record has schema 1.7.
guard_space=$((compress_events + no_event_file))
if [[ -n "$max_collector_bytes" ]]; then
  [[ $delivery -eq 1 && "$guard_space" -eq 1 && "$max_collector_bytes" =~ ^[1-9][0-9]{6,15}$ ]] ||
    refuse "--max-collector-bytes is a number of bytes, for --delivery with --compress-events"
fi
[[ "$min_free_bytes" =~ ^[0-9]{1,15}$ ]] || refuse "--min-free-bytes is a number of bytes"
[[ "$duration" =~ ^[0-9]+$ && "$duration" -ge 5 && "$duration" -le 600 ]] ||
  refuse "--duration must be 5 to 600 seconds"
[[ -r "$expect" ]] || refuse "expectations file not readable: $expect"

smoke_bin="$build_dir/native/forge-sensor/linux/forge_sensor_smoke"
check_bin="$build_dir/native/forge-sensor/forge_sensor_lab_check"
workload_bin="$build_dir/native/forge-sensor/linux/af_lab_workload"
receiver_bin="$build_dir/native/forge-sensor/receiver/forge-sensor-test-receiver"
export_bin="$build_dir/native/forge-sensor/receiver/forge-sensor-receiver-export"
pki_bin="$build_dir/native/forge-sensor/tls/forge-dev-pki"
required_bins=("$smoke_bin" "$check_bin" "$workload_bin")
[[ $delivery -eq 1 ]] && required_bins+=("$receiver_bin" "$export_bin" "$pki_bin")
for file in "${required_bins[@]}"; do
  [[ -x "$file" ]] || refuse "missing $file; build the linux-integration preset first"
done
command -v systemd-run >/dev/null || refuse "systemd-run not found"
command -v setpriv >/dev/null || refuse "setpriv not found"
command -v jq >/dev/null || refuse "jq not found"
[[ "$mode" != file-net-capacity ]] || command -v python3 >/dev/null || refuse "python3 not found"
bpftool_bin="$(command -v bpftool || true)"
[[ -n "$bpftool_bin" ]] || bpftool_bin=/usr/sbin/bpftool
[[ -x "$bpftool_bin" ]] || refuse "bpftool not found"
setpriv_bin="$(command -v setpriv)"
runtime_dir="/run/user/$(id -u)"
[[ -d "$runtime_dir" && -O "$runtime_dir" ]] || refuse "$runtime_dir is not the caller's runtime directory"

if [[ "$guard_space" -eq 1 ]]; then
  # An export program left behind by an earlier run would be measured with this one. It is named, not ended.
  command -v pgrep >/dev/null || refuse "pgrep not found"
  left_behind="$(pgrep -f -l forge-sensor-receiver-export | tr '\n' ';')" || true
  [[ -z "$left_behind" ]] || refuse "an export program of an earlier run is still there (process $left_behind)"
  # Before anything is written: room for the largest size of this run, and the reserve.
  stored_opens=$((rate * seconds + burst_opens))
  [[ "$no_event_file" -eq 0 ]] || stored_opens=0
  needed_bytes=$(($(python3 -I "$here/event-file.py" need --opens "$stored_opens") + min_free_bytes))
  free_bytes="$(df -B1 --output=avail -- "$HOME" | tail -n 1 | tr -d ' ')"
  [[ "$free_bytes" =~ ^[0-9]+$ && "$free_bytes" -ge "$needed_bytes" ]] ||
    refuse "free space ${free_bytes:-unknown} bytes; this run needs $needed_bytes"
fi

random_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
variant=""
[[ $delivery -eq 1 ]] && variant="-delivery"
run_dir="$HOME/agentforge-lab-runs/$stamp-$mode$variant"
mkdir -p -- "$HOME/agentforge-lab-runs"
mkdir -m 0700 -- "$run_dir"
# Synthetic directories: one for the allowlisted workload, one for the out-of-scope control.
synthetic_dir="$runtime_dir/af-lab-$(random_hex 4)"
root="$synthetic_dir/root"
control_root="$synthetic_dir/control"
mkdir -m 0700 -- "$synthetic_dir"
mkdir -m 0700 -- "$root" "$control_root"
argv_marker="af-lab-argv-$(random_hex 8)"
env_marker="af-lab-env-$(random_hex 8)"
name_marker="af-lab-name-$(random_hex 8)"
content_marker="af-lab-content-$(random_hex 8)"
payload_marker="af-lab-payload-$(random_hex 8)"
markers=("$argv_marker" "$env_marker" "$name_marker" "$content_marker" "$payload_marker")
unit="af-lab-$(random_hex 4)"
gate="$run_dir/gate.fifo"
pre="$run_dir/workload.pre"
manifest="$run_dir/workload.manifest.json"
control_manifest="$run_dir/control.manifest.json"
policy="$run_dir/redaction-policy.json"
ready="$run_dir/loader.ready"
finished="$run_dir/loader.finished"
loader_log="$run_dir/loader.log"
workload_id="lab-$mode"
collector_id="lab-forge-sensor"
mkfifo -m 0600 -- "$gate"

log() { printf '[harness] %s\n' "$*"; }

workload_pid=""
watcher_pid=""
space_pid=""
space_low="$run_dir/space.low"
delivery_dir=""
control_stop="$run_dir/control.stop"
stop_space_watch() {
  [[ -n "$space_pid" ]] || return 0
  kill -TERM "$space_pid" 2>/dev/null || true
  wait "$space_pid" 2>/dev/null || true
  space_pid=""
}
cleanup() {
  # Release a workload still waiting at the gate, stop the watcher, remove the FIFO and the
  # synthetic directories. Outputs stay.
  if [[ -n "$workload_pid" ]] && kill -0 "$workload_pid" 2>/dev/null; then
    # shellcheck disable=SC2016 # $1 expands in the inner shell, on purpose
    timeout 5 bash -c 'printf "stop\n" >"$1"' _ "$gate" 2>/dev/null || kill "$workload_pid" 2>/dev/null || true
  fi
  if [[ -n "$watcher_pid" ]]; then
    kill "$watcher_pid" 2>/dev/null || true
  fi
  stop_space_watch
  rm -f -- "$gate"
  # The control of a capacity step ends when this file exists.
  [[ ! -s "$run_dir/control.pre" ]] || touch -- "$control_stop"
  case "$synthetic_dir" in
    "$runtime_dir"/af-lab-*) rm -rf -- "$synthetic_dir" ;;
  esac
  # Delivery: never leave a receiver running or a development key behind.
  if [[ -n "$delivery_dir" && -d "$delivery_dir/pki" ]]; then
    delivery_remove_keys >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

commit="$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)"
dirty="$(git -C "$repo" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
log "mode=$mode delivery=$delivery commit=$commit uncommitted_paths=$dirty host=$(hostname) arch=$(uname -m) kernel=$(uname -r)"
log "run directory: $run_dir"
log "synthetic root: $root (control: $control_root)"

if [[ "$guard_space" -eq 1 ]]; then
  python3 -I "$here/event-file.py" watch --run-dir "$run_dir" --min-free "$min_free_bytes" \
    </dev/null >/dev/null 2>"$run_dir/space.err" &
  space_pid=$!
fi

# The lab redaction policy for this root: <root>/secret dropped, <root>/private prefix only, the
# rest of <root> verbatim, every other path redacted.
"$workload_bin" --root "$root" --print-policy >"$policy"
log "redaction policy: $policy ($(jq -r '.policy_version' "$policy"))"

burst=0
[[ "$mode" == "file-net-overflow" ]] && burst=400
# Timing mode: the workload runs the helper's timing loop instead of the manifest sequence.
time_opens=0
timing_baseline="$run_dir/timing-no-sensor.json"
timing_in_scope="$run_dir/timing-in-scope.json"
timing_out_of_scope="$run_dir/timing-out-of-scope.json"
workload_done="$manifest"
rate_args=()
if [[ "$mode" == "file-net-capacity" ]]; then
  workload_done="$run_dir/capacity-workload.json"
  if [[ "$burst_opens" -gt 0 ]]; then
    time_opens="$burst_opens"
  else
    rate_args=(--rate-opens "$rate" --rate-seconds "$seconds")
  fi
fi
if [[ "$mode" == "file-net-timing" ]]; then
  time_opens=20000
  workload_done="$timing_in_scope"
  "$workload_bin" --root "$control_root" --time-opens "$time_opens" >"$timing_baseline"
  log "without the sensor: $(jq -c '{opens, ns_per_open_close}' "$timing_baseline")"
fi

# 1. Synthetic workload in its own transient cgroup; it blocks at the gate.
# In the cause test it and its neighbours name their weight (the usual one): only then does the service manager
# switch the processor controller on for them, and it must be on in the runs without the idle loop too.
scope=(systemd-run --user --scope --quiet --collect)
[[ "$calculation" -eq 0 ]] || scope+=(--property=CPUWeight=100)
"${scope[@]}" --unit="$unit" -- \
  bash "$here/workload-file-net.sh" --gate "$gate" --pre "$pre" --helper "$workload_bin" \
  --root "$root" --manifest "$manifest" --burst "$burst" \
  --time-opens "$time_opens" --timing-out "$([[ "$mode" == file-net-capacity ]] && echo "$workload_done" || echo "$timing_in_scope")" \
  "${rate_args[@]}" \
  --argv-marker "$argv_marker" --env-marker "$env_marker" --name-marker "$name_marker" \
  --content-marker "$content_marker" --payload-marker "$payload_marker" \
  </dev/null >"$run_dir/workload.out" 2>&1 &
for _ in $(seq 1 100); do
  [[ -s "$pre" ]] && break
  sleep 0.1
done
[[ -s "$pre" ]] || { echo "run-file-net: the workload did not start in its scope" >&2; exit 1; }
cgroup_path="$(sed -n 's/^cgroup_path=//p' "$pre")"
cgroup_id="$(sed -n 's/^cgroup_id=//p' "$pre")"
workload_pid="$(sed -n 's/^workload_pid=//p' "$pre")"
log "workload pid=$workload_pid in $cgroup_path (cgroup id $cgroup_id), waiting at the gate"

# 2. Baseline for the detach check.
bpf_state() {
  # Prints "<af_ programs> <af_ maps> <all links>"; read-only bpftool listing.
  local progs maps links
  progs="$(sudo -- "$bpftool_bin" -j prog show | jq '[.[] | select((.name // "") | startswith("af_"))] | length')"
  maps="$(sudo -- "$bpftool_bin" -j map show | jq '[.[] | select((.name // "") | startswith("af_"))] | length')"
  links="$(sudo -- "$bpftool_bin" -j link show | jq 'length')"
  printf '%s %s %s\n' "$progs" "$maps" "$links"
}
echo
echo "Privileged read-only commands for the detach check (before and after the run):"
echo "  sudo -- $bpftool_bin -j prog show"
echo "  sudo -- $bpftool_bin -j map show"
echo "  sudo -- $bpftool_bin -j link show"
read -r before_progs before_maps before_links < <(bpf_state)
log "before: af_ programs=$before_progs af_ maps=$before_maps links (all)=$before_links"

# 2b. Delivery: development PKI, test receiver and the collector's configuration 1.3 (no privilege).
if [[ $delivery -eq 1 ]]; then
  # shellcheck source=native/forge-sensor/tests/lab/delivery-lib.sh
  . "$here/delivery-lib.sh"
  delivery_init "$run_dir/delivery" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
    { echo "run-file-net: the delivery setup failed" >&2; exit 1; }
  receiver_args=()
  [[ -z "$max_collector_bytes" ]] || receiver_args=(--max-collector-bytes "$max_collector_bytes")
  delivery_start_receiver r1 127.0.0.1:0 ${receiver_args[@]+"${receiver_args[@]}"} ||
    { echo "run-file-net: the test receiver did not start" >&2; exit 1; }
  delivery_write_config linux_ebpf "$delivery_receiver_port" "lab-delivery-$mode"
  # Shows in the record that every step has its own PKI; the certificate itself is removed.
  sha256sum -- "$delivery_dir/pki/collector-$collector_id.crt" >"$run_dir/collector-certificate.sha256"
  log "delivery: test receiver (pid $delivery_receiver_pid) on 127.0.0.1:$delivery_receiver_port; PKI, spool and log in $delivery_dir"
fi

# The health interval, passed explicitly (it is the loader's default) so that the interval figures
# of a capacity step (capacity-health.jq) use the interval the loader actually wrote at.
health_interval_ms=1000

# 3. Loader command. Both hook groups are required: a failure to load or attach fails the start.
loader_args=(
  "$smoke_bin" --confirm-host "$(hostname)" --cgroup-path "$cgroup_path"
  --workload-id "$workload_id" --synthetic-workload --format "$format"
  --file-hooks required --network-hooks required --file-open-mode all
  --redaction-policy "$policy"
  --health-out "$run_dir/health.ndjson" --health-interval-ms "$health_interval_ms"
  --summary-out "$run_dir/summary.json" --report-out "$run_dir/capability-report.json"
  --ready-file "$ready" --duration-s "$duration"
)
# json: events to a file; pretty: event lines on the loader's standard output (redirected below);
# delivery: events to the spool and the receiver (exported to events.ndjson after the run).
if [[ $delivery -eq 1 ]]; then
  # A capacity step can leave a large backlog in the spool at stop; it gets a longer drain, and
  # whatever is still undrained is reported (summary delivery.drained), never hidden.
  drain_timeout_s=30
  if [[ "$mode" == "file-net-capacity" ]]; then
    drain_timeout_s=120
    loader_args+=(--latency-out "$run_dir/latency.ndjson")
  fi
  loader_args+=(--collector-id "$collector_id" --delivery-config "$delivery_dir/collector.json"
    --drain-timeout-s "$drain_timeout_s")
elif [[ "$no_event_file" -eq 1 ]]; then
  # The loader formats and writes every event as in I1; only the disk is left out.
  loader_args+=(--events-out /dev/null)
elif [[ "$format" == json ]]; then
  loader_args+=(--events-out "$run_dir/events.ndjson")
fi
case "$mode" in
  file-net) loader_args+=(--raw-capture-out "$run_dir/raw-capture.ndjson" --raw-capture-max 64) ;;
  file-net-overflow) loader_args+=(--ring-bytes 4096 --pause-consumer-ms 5000) ;;
  file-net-timing) ;;
  file-net-capacity) loader_args+=(--ring-bytes "$ring_bytes") ;;
esac
# shellcheck disable=SC2054 # the commas belong to setpriv's capability lists
privileged=(
  sudo -- "$setpriv_bin" --reuid="$(id -u)" --regid="$(id -g)" --init-groups
  --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon
  -- "${loader_args[@]}"
)

# Per-thread CPU of the loader (utime and stime in clock ticks, from /proc; the loader runs as
# this user, so no privilege is needed): "<tid> <comm> <utime> <stime>" per line.
thread_cpu() {
  local task
  for task in /proc/"$1"/task/*; do
    [[ -r "$task/stat" ]] || continue
    awk '{ c = $0; sub(/^[0-9]+ \(/, "", c); sub(/\).*/, "", c); n = split($0, f, ") "); split(f[n], r, " ");
           printf "%s %s %s %s\n", $1, c, r[12], r[13] }' "$task/stat"
  done
}

# Loader memory (VmHWM and VmRSS in KiB, from /proc; no privilege needed) and guest
# MemAvailable in KiB: "<key> <kib>" per line.
memory_sample() {
  awk '/^(VmHWM|VmRSS):/ { sub(":", "", $1); print $1, $2 }' "/proc/$1/status" 2>/dev/null || true
  awk '/^MemAvailable:/ { print "MemAvailable", $2 }' /proc/meminfo
}

# One reading of the loader's threads and, with a receiver, of its threads (capacity-measures.py).
cpu_reading() { # cpu_reading <loader pid> <file>
  local processes=("loader=$1")
  [[ $delivery -eq 0 ]] || processes+=("receiver=$delivery_receiver_pid")
  python3 -I "$here/capacity-measures.py" cpu --out "$2" "${processes[@]}" ||
    log "no CPU reading for $2; the step's record will say so"
}

# The control of a capacity step: from before the load until after it, in its own cgroup.
control_pid=""
start_control() {
  (
    status=0
    "${scope[@]}" --unit="$unit-control" -- \
      bash "$here/control-file-net.sh" "$run_dir/control.pre" "$run_dir/control.json" \
      "$workload_bin" --root "$control_root" --control-opens 10 \
      --started-file "$run_dir/control.started" --stop-file "$control_stop" \
      </dev/null 2>"$run_dir/control.err" || status=$?
    echo "$status" >"$run_dir/control.exit"
  ) &
  control_pid=$!
  local _
  for _ in $(seq 1 50); do
    [[ -e "$run_dir/control.started" ]] && return 0
    sleep 0.1
  done
  log "the control did not start in 5 s; the step's record will say so"
}

# The two programs of the cause test, from before the first reading until after the last one. They end with
# this shell, also when it is killed.
calculation_pid=""
idle_loop_pid=""
start_cause_test() { # start_cause_test <loader pid>
  [[ "$calculation" -gt 0 ]] || return 0
  local programs=("loader=$1" "generator=$workload_pid")
  [[ $delivery -eq 0 ]] || programs+=("receiver=$delivery_receiver_pid")
  if [[ "$idle_loop" -eq 1 ]]; then
    systemd-run --user --scope --quiet --collect --unit="$unit-loop" --property=CPUWeight=idle -- \
      python3 -I "$here/cause-test.py" loop --out "$run_dir/idle-loop.json" </dev/null &
    idle_loop_pid=$!
    local _
    for _ in $(seq 1 50); do
      [[ -s "$run_dir/idle-loop.json" ]] && break
      sleep 0.1
    done
    programs+=("loop=$idle_loop_pid")
  fi
  # In which groups of the scheduler these programs are; the record of the step keeps it.
  python3 -I "$here/cause-test.py" groups --out "$run_dir/cause-groups.json" "${programs[@]}" ||
    log "the groups of the scheduler are not known; the step's record will say so"
  python3 -I "$here/cause-test.py" calculation --rounds "$calculation" --out "$run_dir/calculation.json" </dev/null &
  calculation_pid=$!
}
stop_cause_test() {
  local pid
  for pid in $calculation_pid $idle_loop_pid; do
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" || log "a program of the cause test failed; the step's record will say so"
  done
}

# 4. Watcher: once the loader reports ready, open the gate, wait for the workload, run the same
#    workload outside the allowlisted cgroup (negative test), then stop the loader.
watch_and_drive() {
  local loader_pid="" waited=0
  while [[ ! -s "$ready" ]]; do
    [[ -e "$finished" ]] && return 0
    sleep 0.2
    waited=$((waited + 1))
    [[ "$waited" -lt 1500 ]] || { log "no ready file after 300 s; leaving the loader to its duration limit"; return 0; }
  done
  loader_pid="$(sed -n 's/^pid=//p' "$ready")"
  if [[ -e "$space_low" ]]; then
    log "the free space is below $min_free_bytes bytes; stopping before the load"
    kill -INT "$loader_pid"
    return 0
  fi
  log "loader attached (pid $loader_pid); opening the gate"
  if [[ "$mode" == "file-net-capacity" ]]; then
    start_control
    start_cause_test "$loader_pid"
    cpu_reading "$loader_pid" "$run_dir/cpu-start.json"
    thread_cpu "$loader_pid" >"$run_dir/loader-cpu-start.txt"
    memory_sample "$loader_pid" >"$run_dir/loader-mem-start.txt"
  fi
  printf 'go\n' >"$gate"
  # The driver of a baseline and the Mac take a host sample at this line, inside the window of a burst.
  [[ "$guard_space" -eq 0 ]] || log "the gate is open"
  local wait_ticks=300
  [[ "$mode" == "file-net-capacity" ]] && wait_ticks=$(((seconds + 30) * 10))
  for _ in $(seq 1 "$wait_ticks"); do
    [[ -s "$workload_done" ]] && break
    if [[ -e "$space_low" ]]; then
      log "the free space fell below $min_free_bytes bytes; stopping the load"
      systemctl --user kill --signal=TERM "$unit.scope" || log "the load could not be stopped"
      break
    fi
    sleep 0.1
  done
  [[ -s "$workload_done" ]] || log "the workload did not finish in time"
  if [[ "$mode" == "file-net-capacity" ]]; then
    # The threads at the end of the load, for the receiver's busiest one; the reading two seconds later stays.
    [[ "$guard_space" -eq 0 ]] || cpu_reading "$loader_pid" "$run_dir/cpu-load-end.json"
    touch -- "$control_stop"
    wait "$control_pid" || true # its status is in control.exit
    sleep 2                     # let the consumer drain what the ring kept
    cpu_reading "$loader_pid" "$run_dir/cpu-end.json"
    thread_cpu "$loader_pid" >"$run_dir/loader-cpu-end.txt"
    memory_sample "$loader_pid" >"$run_dir/loader-mem-end.txt"
    stop_cause_test
  elif [[ "$mode" == "file-net-timing" ]]; then
    log "timing the same calls outside the allowlisted cgroup"
    "$workload_bin" --root "$control_root" --time-opens "$time_opens" >"$timing_out_of_scope" ||
      log "out-of-scope timing failed"
  else
    log "running the control workload outside the allowlisted cgroup"
    AF_LAB_MARKER="$env_marker" "$workload_bin" --root "$control_root" --manifest "$control_manifest" \
      --name-marker "$name_marker" --content-marker "$content_marker" \
      --payload-marker "$payload_marker" --argv-marker "$argv_marker" \
      >"$run_dir/control.out" 2>&1 || log "control workload failed"
  fi
  if [[ "$mode" == "file-net-overflow" ]]; then
    sleep 6 # past the 5 s consumer pause, so the consumer drains what the ring kept
  else
    sleep 1
  fi
  log "sending SIGINT to the loader"
  kill -INT "$loader_pid"
}
watch_and_drive &
watcher_pid=$!

echo
echo "Privileged loader command (CAP_BPF and CAP_PERFMON only, runs as $(id -un)):"
printf '  %q' "${privileged[@]}"
echo
echo
set +e
if [[ "$format" == pretty ]]; then
  "${privileged[@]}" >"$run_dir/events.pretty.txt" 2> >(tee "$loader_log" >&2)
else
  "${privileged[@]}" 2> >(tee "$loader_log" >&2)
fi
loader_exit=$?
set -e
touch -- "$finished"
wait "$watcher_pid" 2>/dev/null || true
watcher_pid=""
log "loader exit status: $loader_exit"

# 5. Detach check.
sleep 1
read -r after_progs after_maps after_links < <(bpf_state)
log "after:  af_ programs=$after_progs af_ maps=$after_maps links (all)=$after_links"
detach_ok=0
if [[ "$after_progs" -eq 0 && "$after_maps" -eq 0 && "$after_links" -eq "$before_links" ]]; then
  detach_ok=1
fi

# 5b. Delivery: stop the receiver, export what its log holds, remove the keys and the stores.
delivery_exit=0
if [[ $delivery -eq 1 && -e "$space_low" ]]; then
  # No export without room: what the receiver stored stays in its log.
  delivery_remove_keys || log "the development PKI could not be removed"
elif [[ $delivery -eq 1 ]]; then
  delivery_compress_events=$compress_events
  delivery_finish "$run_dir/events.ndjson" "$run_dir/lifecycle.ndjson"
  [[ -s "$delivery_dir/export-report.json" ]] &&
    cp -- "$delivery_dir/export-report.json" "$run_dir/export-report.json"
  log "delivery: receiver stopped cleanly=$delivery_receiver_clean, exported=$delivery_export_ok, keys removed=$delivery_keys_removed, stores removed=$delivery_stores_removed"
fi

# 5c. The compressed event file: in I1 packed now, beside the original; one pass over the content; the
# watch over the free space ends here.
if [[ "$guard_space" -eq 1 ]]; then
  if [[ $delivery -eq 0 && "$no_event_file" -eq 0 && ! -e "$space_low" ]]; then
    python3 -I "$here/event-file.py" pack --run-dir "$run_dir" || log "the event file was not compressed"
  fi
  if [[ "$no_event_file" -eq 0 && ! -e "$space_low" ]]; then
    control_cgroup="$(sed -n 's/^cgroup_id=//p' "$run_dir/control.pre" 2>/dev/null || true)"
    scan_args=(--run-dir "$run_dir" --workload-cgroup "$cgroup_id" --forbid "$argv_marker" --forbid "$env_marker")
    [[ -z "$control_cgroup" ]] || scan_args+=(--control-cgroup "$control_cgroup")
    python3 -I "$here/event-file.py" scan "${scan_args[@]}" || log "the event file could not be read"
  fi
  stop_space_watch
  if [[ -e "$space_low" ]]; then
    {
      echo "mode=$mode"
      echo "delivery=$delivery"
      echo "result=STOPPED (disk)"
      echo "commit=$commit"
      echo "loader_exit=$loader_exit"
      echo "detach_ok=$detach_ok"
      echo "space.low: $(cat -- "$space_low")"
    } | tee "$run_dir/run-summary.txt"
    echo
    echo "RESULT: STOPPED for lack of space ($mode$variant). Everything written so far is kept: $run_dir"
    exit 3
  fi
fi

# 6. Verify. The manifests are the workload's own record and are not scanned for markers; every
#    sensor output is.
marker_planted=1
if [[ "$mode" == "file-net-capacity" ]]; then
  # A measurement: it passes when the run stops cleanly, every counter identity holds, the
  # workload reported its count, no marker leaked and every data event is of the workload's cgroup,
  # none of the control's. Loss is the result, not a failure; an incomplete measure is in the record.
  events_file="$run_dir/events.ndjson"
  [[ "$format" == pretty ]] && events_file="$run_dir/events.pretty.txt"
  configuration=I1
  [[ $delivery -eq 1 ]] && configuration=I2
  [[ "$no_event_file" -eq 1 ]] && configuration=I1-null
  measures="$run_dir/capacity-measures.json"
  measure_args=(--run-dir "$run_dir" --configuration "$configuration")
  # The markers: in the loader's log, and in the event file itself or, compressed, in its one pass.
  marker_files=("$loader_log")
  marker_scan=not_used
  step_version=1.6
  if [[ "$compress_events" -eq 1 ]]; then
    measure_args+=(--compressed-events)
    marker_scan="$(jq -c '.lines_with_forbidden_text' "$run_dir/event-scan.json" 2>/dev/null)" || marker_scan=unknown
    step_version=1.7
    [[ "$calculation" -eq 0 ]] || measure_args+=(--calculation)
    [[ "$idle_loop" -eq 0 ]] || measure_args+=(--idle-loop)
    [[ -z "$max_collector_bytes" ]] || measure_args+=(--max-collector-bytes "$max_collector_bytes")
  elif [[ "$no_event_file" -eq 1 ]]; then
    step_version=1.7
  else
    marker_files+=("$events_file")
  fi
  python3 -I "$here/capacity-measures.py" figures "${measure_args[@]}" >"$measures" || log "the step's measures could not be computed"
  # A control that never started has no cgroup: then no event outside the workload's is all there is to
  # show, and the record says that the control is incomplete. One in the workload's own cgroup fails.
  isolation='.control | .events_outside_workload_cgroup == 0 and
    (.events_from_control_cgroup == 0 or (.cgroup_id == null and .exit != null and .exit != 0))'
  # The pretty stream has no cgroup IDs to check.
  [[ "$format" == pretty ]] && isolation=true
  # Without an event file the kernel's counters show it: the records of the workload's cgroup exceed the
  # offered opens by its few own ones, not by the number of the control's operations.
  [[ "$no_event_file" -eq 0 ]] || isolation='.counter_check.control_apart == true'
  set +e
  {
    jq -e '.stop_reason == "SIGINT" and ([.reconciliation[]] | all)' "$run_dir/summary.json" >/dev/null &&
      [[ -s "$workload_done" ]] &&
      ! grep -qF -e "$argv_marker" -e "$env_marker" "${marker_files[@]}" &&
      [[ "$marker_scan" == not_used || "$marker_scan" == 0 ]] &&
      jq -e "$isolation" "$measures" >/dev/null
  }
  check_exit=$?
  set -e
  ticks="$(getconf CLK_TCK)"
  # The generator's fields, copied as reported (capacity-workload.jq): a false met flag stays
  # false. Pacing is decided by run-capacity.sh from these exact counts.
  step_kind=rate
  if [[ "$burst_opens" -gt 0 ]]; then step_kind=burst; fi
  workload_fields="$(jq -c --arg kind "$step_kind" --arg rate "$rate" --arg seconds "$seconds" \
    --arg burst "$burst_opens" -f "$here/capacity-workload.jq" "$workload_done")"
  # Interval figures from the health stream (instrumentation proposal I-1, I-2): labelled
  # "sampled" except the queue watermark; an unreadable stream gives an invalid figure, never zero.
  health_figures="$(jq -c -s --argjson interval_ms "$health_interval_ms" -f "$here/capacity-health.jq" \
    "$run_dir/health.ndjson" 2>/dev/null)" ||
    health_figures='{"valid":false,"reason":"health stream missing or not JSON"}'
  # Delivery (configuration I2, step schema 1.5 and 1.6): the collector's delivery member as reported and
  # the receiver's stored event count, as a decimal string; a missing value stays null, so the
  # classifier calls the step invalid rather than loss-free (capacity-classify.jq). "spool" is the
  # summary's delivery.spool (lab summary 1.3, I-3): the commit-state counters, a measurement for
  # the pilot, not a loss criterion; null from an older summary.
  delivery_member=null
  if [[ $delivery -eq 1 ]]; then
    delivery_member="$(jq -c -n --slurpfile s "$run_dir/summary.json" \
      --slurpfile e "$run_dir/export-report.json" '
      ($s[0].delivery // {}) as $d | ($e[0].records.events // null) as $ev |
      {drained: (if ($d | has("drained")) then $d.drained else null end), spool_loss: ($d.spool_loss // null),
       transport_loss: ($d.transport_loss // null), sender: ($d.sender // null),
       receiver_events: (if ($ev | type) == "number" then ($ev | tostring) else null end),
       receiver_lifecycle_records: ($e[0].records.lifecycle // null),
       receiver_batches: ($e[0].batches // null), stream: ($d.stream // null),
       degraded_reasons: ($d.degraded_reasons // null), spool: ($d.spool // null)}' 2>/dev/null)" ||
      delivery_member='{"drained":null,"spool_loss":null,"transport_loss":null,"sender":null,"receiver_events":null,"reason":"summary or export report missing or not JSON"}'
  fi
  jq -n --slurpfile summary "$run_dir/summary.json" --argjson wf "$workload_fields" \
    --argjson health_figures "$health_figures" --arg configuration "$configuration" \
    --argjson delivery "$delivery_member" --slurpfile measures "$measures" \
    --rawfile cpu_start "$run_dir/loader-cpu-start.txt" --rawfile cpu_end "$run_dir/loader-cpu-end.txt" \
    --rawfile mem_start "$run_dir/loader-mem-start.txt" --rawfile mem_end "$run_dir/loader-mem-end.txt" \
    --arg detach_ok "$detach_ok" --arg before "$before_progs $before_maps $before_links" \
    --arg after "$after_progs $after_maps $after_links" \
    --arg ring "$ring_bytes" --arg format "$format" --arg rate "$rate" --arg seconds "$seconds" \
    --arg burst "$burst_opens" --arg ticks "$ticks" --arg commit "$commit" --arg kernel "$(uname -r)" \
    --arg version "$step_version" '
    def cpu($text): [$text | split("\n")[] | select(length > 0) | split(" ") |
      {tid: .[0], comm: .[1], ticks: ((.[2] | tonumber) + (.[3] | tonumber))}];
    def mem($text): [$text | split("\n")[] | select(length > 0) | split(" ") |
      {(.[0]): (.[1] | tonumber)}] | add // {};
    def counts($text): $text | split(" ") | map(tonumber) |
      {af_programs: .[0], af_maps: .[1], links_all: .[2]};
    ($summary[0]) as $s | mem($mem_start) as $m0 | mem($mem_end) as $m1 |
    (cpu($cpu_start) | map({(.tid): .ticks}) | add // {}) as $a |
    {schema: "agentforge.sensor.lab_capacity_step", schema_version: $version, commit: $commit,
     kernel: $kernel, configuration: $configuration, ring_bytes: ($ring | tonumber), format: $format,
     requested_rate_per_second: ($rate | tonumber), requested_seconds: ($seconds | tonumber),
     burst_opens: ($burst | tonumber),
     offered_opens: $wf.offered_opens, workload_target_opens: $wf.workload_target_opens,
     workload_elapsed_ns: $wf.workload_elapsed_ns,
     achieved_rate_per_second: $wf.achieved_rate_per_second,
     achieved_rate_per_second_exact: $wf.achieved_rate_per_second_exact,
     workload_max_backlog_opens: $wf.workload_max_backlog_opens,
     workload_met_requested_rate: $wf.workload_met_requested_rate,
     file_records_stored: $s.kernel_groups.file.stored,
     file_records_delivered: $s.kernel_groups.file.emitted,
     file_records_emitted_by_kernel: $s.kernel_groups.file.emitted,
     records_numbered_by_kernel: $s.kernel_groups.seq_allocated,
     records_accepted_by_sink: $s.pipeline.sink_accepted,
     file_records_lost_in_kernel: $s.kernel_groups.file.rb_reserve_failed,
     kernel_seq_gaps: $s.kernel_seq_gaps, queue_dropped: $s.pipeline.queue_dropped,
     sink_rejected: $s.pipeline.sink_rejected, received: $s.source_counters.received,
     reconciliation_ok: ([$s.reconciliation[]] | all),
     sensor_counters: ($s | {kernel_groups, kernel_counters, source_counters, pipeline,
                             undelivered_at_stop, kernel_seq_gaps, reconciliation,
                             degraded_reasons}),
     loader_cpu_seconds_by_thread_during_workload:
       (cpu($cpu_end) | map({comm, seconds: ((.ticks - ($a[.tid] // 0)) / ($ticks | tonumber))})),
     loader_memory_kib: {peak_rss_after_workload: ($m1.VmHWM // null),
                         rss_at_gate_open: ($m0.VmRSS // null),
                         rss_after_workload: ($m1.VmRSS // null)},
     guest_mem_available_kib: {at_gate_open: ($m0.MemAvailable // null),
                               after_workload: ($m1.MemAvailable // null)},
     detach: {ok: ($detach_ok == "1"), before: counts($before), after: counts($after)},
     health_figures: $health_figures}
    # Schema 1.6: window, control, loader_cpu, receiver_cpu, queue_policy, losses, measure_faults and,
    # inside delivery, latency and the signs of a fresh receiver (capacity-measures.py). Schema 1.7,
    # with --compress-events: event_file and space as well.
    + (($measures[0] // {}) | del(.delivery))
    + (if $delivery == null then {} else {delivery: ($delivery + ($measures[0].delivery // {}))} end)
    ' >"$run_dir/capacity-step.json"
  checked="clean stop, reconciliation, workload count, no marker, only the workload's cgroup"
  [[ "$no_event_file" -eq 0 ]] ||
    checked="clean stop, reconciliation, workload count, no marker in the log, the control apart by the counters; no event file"
  echo "capacity checks exit $check_exit ($checked)" | tee "$run_dir/check.txt"
  jq -c '{ring_bytes, format, requested_rate_per_second, burst_opens, offered_opens,
          achieved_rate_per_second, records_numbered_by_kernel, file_records_emitted_by_kernel,
          file_records_lost_in_kernel, queue_dropped, records_accepted_by_sink}' \
    "$run_dir/capacity-step.json"
elif [[ "$mode" == "file-net-timing" ]]; then
  # No manifest to compare: the run must stop cleanly with every counter identity holding, and
  # the three timings must exist.
  set +e
  {
    jq -e '.stop_reason == "SIGINT" and ([.reconciliation[]] | all)' "$run_dir/summary.json" >/dev/null &&
      [[ -s "$timing_baseline" && -s "$timing_in_scope" && -s "$timing_out_of_scope" ]] &&
      ! grep -qF -e "$argv_marker" -e "$env_marker" "$run_dir/events.ndjson" "$loader_log"
  }
  check_exit=$?
  set -e
  echo "timing checks exit $check_exit (clean stop, reconciliation, three timings, no marker)" |
    tee "$run_dir/check.txt"
else
  check_args=(
    --mode "$mode" --summary "$run_dir/summary.json" --events "$run_dir/events.ndjson"
    --health "$run_dir/health.ndjson" --report "$run_dir/capability-report.json"
    --expect "$expect" --manifest "$manifest" --scan "$loader_log"
    # DC-VAL-004 (2026-12-21): the workload ID with or without delivery, so the check verifies
    # the workload object (identifier, resolution method, attribution method, confidence, class)
    # on every event. Runs before this change were judged without it when they ran without
    # delivery; their results stay as recorded, and their check counts are not comparable with
    # later runs without a note.
    --workload-id "$workload_id"
  )
  for marker in "${markers[@]}"; do
    check_args+=(--forbid "$marker")
  done
  if [[ "$mode" == "file-net" ]]; then
    check_args+=(--control-manifest "$control_manifest" --raw-capture "$run_dir/raw-capture.ndjson")
  fi
  if [[ $delivery -eq 1 ]]; then
    check_args+=(--lifecycle "$run_dir/lifecycle.ndjson"
      --export-report "$run_dir/export-report.json")
    for file in "$delivery_dir"/r*.out "$delivery_dir"/r*.err "$delivery_dir"/r*-summary.json; do
      [[ -e "$file" ]] && check_args+=(--scan "$file")
    done
  fi
  set +e
  "$check_bin" "${check_args[@]}" | tee "$run_dir/check.txt"
  check_exit=${PIPESTATUS[0]}
  set -e
  # The markers were really used: the workload's own file is named with the name marker and
  # holds the content marker.
  marker_planted=0
  planted_file="$root/private/p-$name_marker.txt"
  if [[ -f "$planted_file" ]] && grep -qF -- "$content_marker" "$planted_file"; then
    marker_planted=1
  fi
fi

# 6b. Delivery reconciliation: the collector's account against what the receiver's log holds.
if [[ $delivery -eq 1 ]]; then
  delivery_report="$run_dir/delivery-check.txt"
  facts="$(delivery_facts "$run_dir/summary.json" 2>/dev/null || echo '{}')"
  delivery_report_run "$facts" "$run_dir/lifecycle.ndjson" 1 r1 "$(delivery_expectation "$mode")" \
    >"$delivery_report" || true
  # The session-end checks (profile file-net: one receiver up throughout, one collector run).
  last_run_facts=null
  [[ -s "$run_dir/summary.json" ]] && last_run_facts=$facts
  session_runs="[$(delivery_run_entry loader false "$loader_exit" 0 "$last_run_facts")]" ||
    session_runs="[]" # unreadable runs: the first session check fails
  delivery_check_sessions file-net r1 "$session_runs" >>"$delivery_report" || true
  if grep -q '^FAIL' "$delivery_report" || ! grep -q '^PASS' "$delivery_report"; then
    delivery_exit=1
  fi
  echo
  cat -- "$delivery_report"
fi

# What failed, for a driver that must tell a receiver at its limit from a fault of the harness.
if [[ "$guard_space" -eq 1 ]]; then
  failing=""
  [[ $delivery -eq 0 ]] || failing="$(grep '^FAIL' "$run_dir/delivery-check.txt" || true)"
  jq -n --arg loader "$loader_exit" --arg detach "$detach_ok" --arg check "$check_exit" \
    --arg delivery "$delivery_exit" --arg exported "${delivery_export_ok:-1}" --arg failing "$failing" '
    {loader_exit: ($loader | tonumber), detach_ok: ($detach == "1"), check_exit: ($check | tonumber),
     delivery_exit: ($delivery | tonumber), exported: ($exported == "1"),
     failing_lines: [$failing | split("\n")[] | select(length > 0)]}' >"$run_dir/step-checks.json"
fi

result="PASS"
[[ "$loader_exit" -eq 0 && "$detach_ok" -eq 1 && "$check_exit" -eq 0 && "$marker_planted" -eq 1 &&
  "$delivery_exit" -eq 0 ]] || result="FAIL"
{
  echo "mode=$mode"
  echo "delivery=$delivery"
  echo "result=$result"
  echo "commit=$commit"
  echo "uncommitted_paths=$dirty"
  echo "utc=$stamp"
  echo "host=$(hostname)"
  echo "architecture=$(uname -m)"
  echo "kernel=$(uname -r)"
  echo "loader_exit=$loader_exit expected=0"
  echo "checker_exit=$check_exit"
  [[ $delivery -eq 1 ]] && echo "delivery_checks_exit=$delivery_exit"
  echo "markers_planted_by_workload=$marker_planted"
  echo "detach before: af_programs=$before_progs af_maps=$before_maps links=$before_links"
  echo "detach after:  af_programs=$after_progs af_maps=$after_maps links=$after_links"
  echo "detach_ok=$detach_ok"
  if [[ -s "$run_dir/summary.json" ]]; then
    jq -c '{stop_reason, source_kind, effective_capabilities, hook_groups, file_open_mode,
            redaction_policy_version, kernel_counters, kernel_groups, kernel_seq_gaps,
            undelivered_at_stop, pipeline, last_sequence, final_state, degraded_reasons,
            reconciliation, raw_capture, bpf_descriptors_after_stop, delivery}' "$run_dir/summary.json"
  fi
  if [[ -s "$run_dir/export-report.json" ]]; then
    jq -c '{receiver_log: {batches, records: {events: .records.events, lifecycle: .records.lifecycle},
            loss_markers: {count: .loss_markers.count, sequences: .loss_markers.sequences}, streams}}' \
      "$run_dir/export-report.json"
  fi
  if [[ "$mode" == "file-net-timing" ]]; then
    echo "time of $time_opens open and close calls of one synthetic file (indicative, 2 vCPU guest):"
    for timing in "$timing_baseline" "$timing_out_of_scope" "$timing_in_scope"; do
      [[ -s "$timing" ]] && echo "  $(basename -- "$timing" .json): $(jq -c '{opens, failed, elapsed_ns, ns_per_open_close}' "$timing")"
    done
  fi
  if [[ "$compress_events" -eq 1 ]]; then
    echo "events by contract and operation, from the compressed file:"
    jq -r '.events_by_kind | to_entries[] | "\(.value) \(.key)"' "$run_dir/event-scan.json" || true
  elif [[ "$no_event_file" -eq 1 ]]; then
    echo "no event file was written; what was captured is known by the counters alone"
  elif [[ -s "$run_dir/events.ndjson" ]]; then
    echo "events by contract and operation:"
    jq -r '[.schema, (.event_type // .operation)] | join(" ")' "$run_dir/events.ndjson" | sort | uniq -c
  fi
} >"$run_dir/run-summary.txt"
echo
cat -- "$run_dir/run-summary.txt"
echo "guest memory and disk after the run:"
free -h
df -h /
echo
echo "RESULT: $result ($mode$variant). Outputs: $run_dir"
[[ "$result" == "PASS" ]]
