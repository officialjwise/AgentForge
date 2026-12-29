#!/usr/bin/env bash
# Phase 1B live lab run: ForgeSensor exec/exit collection against a known synthetic workload; with
# --delivery, the Phase 1D end-to-end run through the spool, the sender and a test receiver.
#
# Runs on agentforge-lab only, as the non-root lab user, in an interactive terminal
# (ssh -t agentforge-lab ...). It does all setup without privileges and elevates exactly two
# things, each printed in full before sudo asks for the password:
#   1. the loader: forge_sensor_smoke under setpriv with CAP_BPF and CAP_PERFMON only, running as
#      the lab user (never root, never CAP_SYS_ADMIN); the restart mode runs it twice;
#   2. read-only detach checks: bpftool prog/link/map show, before and after every loader run.
# The password is typed by the owner at sudo's own prompt; this script never reads or stores it.
#
# Modes:
#   smoke            complete expected event set, zero loss, control workload not observed
#   overflow         4 KiB ring buffer, consumer paused 5 s: reservation failures counted
#   signal           stopped by SIGTERM: clean detach and reconciliation
#   sigkill          loader killed with SIGKILL: no summary; the kernel must release every
#                    program, link and map when the process dies (detach check only)
#   attach-optional  an extra hook that cannot attach is marked optional: degraded, events complete
#   attach-required  the same hook marked required: start fails closed, nothing collected
#   restart          (--delivery only) the loader is killed with SIGKILL after the workload, then
#                    started again on the same spool and stopped by SIGINT
#
# Phase 1D delivery (--delivery; modes smoke, signal and restart): the loader sends its events and
# lifecycle records through the encrypted spool and the sender over TLS 1.3 with mutual
# authentication to a test receiver this script starts (non-root, on 127.0.0.1, with a development
# PKI made for the run; delivery-lib.sh). After the run the receiver's log is exported and judged:
# the events the checker reads are what the receiver stored, and the collector's and the
# receiver's accounts are reconciled (delivery-check.jq). Every delivery setting keeps its
# default; the ring buffer and the queue stay the loader's. --receiver-outage (smoke only): the
# receiver stops itself after storing the first batch and before its ACK (its test hook), stays
# down while the workload runs and comes back on the same port and log; the stored batch must be
# settled or answered duplicate, never stored twice, and the spooled records must arrive. In the
# restart mode the killed run's stream must be contiguous from 1 without sensor_stop and the
# restarted run's stream whole. --spool-full (smoke only): the spool gets the smallest budget the
# workload's burst fits in with a margin (32 KiB, 8 KiB segments, 4 KiB batches); after the
# workload's events reached the receiver, the receiver is stopped, the spool fills with lifecycle
# records until it drops some (health reports the spool's loss), and the receiver comes back on the
# same port and log. The loss, and no other, must be reported and marked exactly: the checker and
# the reconciliation run with the spool-loss expectation, and every workload event must arrive.
# The development PKI, the spool and the receiver's log are removed after the export; the exported
# files, summaries and reports stay.
#
# Outputs go to ~/agentforge-lab-runs/<utc>-<mode>[-delivery|-outage|-spoolfull]/ (outside the
# repository):
# events, health, summary, capability report, loader log, checker output and a sanitized run
# summary; with delivery also the lifecycle records, the receiver summaries, the export report and
# the delivery checks. They are synthetic-workload observations; nothing is uploaded anywhere.
#
# Exit codes: 0 the run met every check for its mode; 1 a check failed; 2 usage or environment
# refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../../../.." && pwd)"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname>
          [--mode smoke|overflow|signal|sigkill|attach-optional|attach-required|restart]
          [--delivery [--receiver-outage | --spool-full]] [--duration <5..600 seconds>]
          [--expect <expectations.json>] [--build-dir <dir>]
USAGE
}

confirm_host=""
mode="smoke"
duration=""
expect="$here/expectations/exec-exit.json"
build_dir="$repo/build/linux-integration"
delivery=0
outage=0
spool_full=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host | --mode | --duration | --expect | --build-dir)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      case "$1" in
        --confirm-host) confirm_host="$2" ;;
        --mode) mode="$2" ;;
        --duration) duration="$2" ;;
        --expect) expect="$2" ;;
        --build-dir) build_dir="$2" ;;
      esac
      shift 2
      ;;
    --delivery) delivery=1; shift ;;
    --receiver-outage) outage=1; shift ;;
    --spool-full) spool_full=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done

refuse() {
  echo "run-exec-exit-smoke: refusing: $*" >&2
  exit 2
}

[[ "$(uname -s)" == "Linux" ]] || refuse "not Linux; run it inside agentforge-lab"
[[ -n "$confirm_host" && "$confirm_host" == "$(hostname)" ]] ||
  refuse "--confirm-host must equal this machine's hostname"
[[ "$(id -u)" -ne 0 ]] || refuse "run as the non-root lab user; only the loader is elevated"
[[ -t 0 ]] || refuse "needs an interactive terminal for sudo (use ssh -t)"
case "$mode" in
  smoke | overflow | signal | sigkill | attach-optional | attach-required | restart) ;;
  *) usage; exit 2 ;;
esac
if [[ $delivery -eq 1 ]]; then
  case "$mode" in
    smoke | signal | restart) ;;
    *) refuse "--delivery runs the modes smoke, signal and restart" ;;
  esac
fi
[[ "$mode" != restart || $delivery -eq 1 ]] || refuse "the restart mode needs --delivery"
[[ $outage -eq 0 || ($delivery -eq 1 && "$mode" == smoke) ]] ||
  refuse "--receiver-outage needs --delivery and the smoke mode"
[[ $spool_full -eq 0 || ($delivery -eq 1 && "$mode" == smoke && $outage -eq 0) ]] ||
  refuse "--spool-full needs --delivery and the smoke mode, without --receiver-outage"
# The spool-full run waits for the spool to fill and for the receiver's return: 300 s by default.
if [[ -z "$duration" ]]; then
  duration=20
  [[ $spool_full -eq 1 ]] && duration=300
fi
[[ "$duration" =~ ^[0-9]+$ && "$duration" -ge 5 && "$duration" -le 600 ]] ||
  refuse "--duration must be 5 to 600 seconds"
[[ $spool_full -eq 0 || "$duration" -ge 300 ]] ||
  refuse "--spool-full needs --duration of at least 300 seconds"
[[ -r "$expect" ]] || refuse "expectations file not readable: $expect"

smoke_bin="$build_dir/native/forge-sensor/linux/forge_sensor_smoke"
check_bin="$build_dir/native/forge-sensor/forge_sensor_lab_check"
probe_obj="$build_dir/native/forge-sensor/ebpf/af_attach_probe.bpf.o"
receiver_bin="$build_dir/native/forge-sensor/receiver/forge-sensor-test-receiver"
export_bin="$build_dir/native/forge-sensor/receiver/forge-sensor-receiver-export"
pki_bin="$build_dir/native/forge-sensor/tls/forge-dev-pki"
for file in "$smoke_bin" "$check_bin"; do
  [[ -x "$file" ]] || refuse "missing $file; build the linux-integration preset first"
done
if [[ $delivery -eq 1 ]]; then
  for file in "$receiver_bin" "$export_bin" "$pki_bin"; do
    [[ -x "$file" ]] || refuse "missing $file; build the linux-integration preset first"
  done
fi
if [[ "$mode" == attach-* ]]; then
  [[ -r "$probe_obj" ]] || refuse "missing $probe_obj"
fi
command -v systemd-run >/dev/null || refuse "systemd-run not found"
command -v setpriv >/dev/null || refuse "setpriv not found"
command -v jq >/dev/null || refuse "jq not found"
bpftool_bin="$(command -v bpftool || true)"
[[ -n "$bpftool_bin" ]] || bpftool_bin=/usr/sbin/bpftool
[[ -x "$bpftool_bin" ]] || refuse "bpftool not found"
setpriv_bin="$(command -v setpriv)"

# Workload size from the expectations; overflow uses more children to overrun a 4 KiB ring.
true_runs="$(jq -er '.true_runs' "$expect")"
workload_runs="$true_runs"
[[ "$mode" == "overflow" ]] && workload_runs=60

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
variant=""
[[ $delivery -eq 1 ]] && variant="-delivery"
[[ $outage -eq 1 ]] && variant="-outage"
[[ $spool_full -eq 1 ]] && variant="-spoolfull"
run_dir="$HOME/agentforge-lab-runs/$stamp-$mode$variant"
mkdir -p -- "$HOME/agentforge-lab-runs"
mkdir -m 0700 -- "$run_dir"
marker="af-lab-marker-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
unit="af-lab-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
gate="$run_dir/gate.fifo"
pre="$run_dir/workload.pre"
manifest="$run_dir/workload.manifest"
control_manifest="$run_dir/control.manifest"
ready="$run_dir/loader.ready"
finished="$run_dir/loader.finished"
loader_log="$run_dir/loader.log"
workload_id="lab-exec-exit-$mode"
collector_id="lab-forge-sensor"
mkfifo -m 0600 -- "$gate"

log() { printf '[harness] %s\n' "$*"; }

workload_pid=""
watcher_pid=""
delivery_dir=""
cleanup() {
  # Release a workload still waiting at the gate, stop the watcher, remove the FIFO. Outputs stay.
  if [[ -n "$workload_pid" ]] && kill -0 "$workload_pid" 2>/dev/null; then
    # shellcheck disable=SC2016 # $1 expands in the inner shell, on purpose
    timeout 5 bash -c 'printf "stop\n" >"$1"' _ "$gate" 2>/dev/null || kill "$workload_pid" 2>/dev/null || true
  fi
  if [[ -n "$watcher_pid" ]]; then
    kill "$watcher_pid" 2>/dev/null || true
  fi
  rm -f -- "$gate"
  # Delivery: never leave a receiver running or a development key behind.
  if [[ -n "$delivery_dir" && -d "$delivery_dir/pki" ]]; then
    delivery_remove_keys >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

commit="$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)"
dirty="$(git -C "$repo" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
log "mode=$mode delivery=$delivery receiver_outage=$outage spool_full=$spool_full commit=$commit uncommitted_paths=$dirty host=$(hostname) arch=$(uname -m) kernel=$(uname -r)"
log "run directory: $run_dir"

# 1. Synthetic workload in its own transient cgroup; it blocks at the gate.
systemd-run --user --scope --quiet --collect --unit="$unit" -- \
  bash "$here/workload-exec-exit.sh" --gate "$gate" --pre "$pre" --manifest "$manifest" \
  --runs "$workload_runs" --marker "$marker" </dev/null >"$run_dir/workload.out" 2>&1 &
for _ in $(seq 1 100); do
  [[ -s "$pre" ]] && break
  sleep 0.1
done
[[ -s "$pre" ]] || { echo "run-exec-exit-smoke: the workload did not start in its scope" >&2; exit 1; }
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
drain_timeout=30
first_receiver_pid=""
if [[ $delivery -eq 1 ]]; then
  # shellcheck source=native/forge-sensor/tests/lab/delivery-lib.sh
  . "$here/delivery-lib.sh"
  delivery_init "$run_dir/delivery" "$collector_id" "$pki_bin" "$receiver_bin" "$export_bin" ||
    { echo "run-exec-exit-smoke: the delivery setup failed" >&2; exit 1; }
  receiver_hooks=()
  if [[ $outage -eq 1 ]]; then
    # Test hook: the receiver exits (status 86) after the first batch is durable, before its ACK.
    receiver_hooks=(--crash-after-stored 1 --crash-mode exit --crash-marker "$delivery_dir/r1.crashed")
    drain_timeout=120 # the sender's default backoff reaches 30 s while the receiver is down
  fi
  [[ "$mode" == restart ]] && drain_timeout=60
  delivery_start_receiver r1 127.0.0.1:0 "${receiver_hooks[@]+"${receiver_hooks[@]}"}" ||
    { echo "run-exec-exit-smoke: the test receiver did not start" >&2; exit 1; }
  first_receiver_pid=$delivery_receiver_pid
  delivery_port=$delivery_receiver_port
  if [[ $spool_full -eq 1 ]]; then
    # The spool-full run's spool: 32 KiB holds the workload's burst even if none of it is trimmed
    # in time (at most one 8 KiB segment of settled records stays until it rotates); lifecycle
    # records then fill it in about a minute while the receiver is down. Batches must fit the
    # 4 KiB records. Every other setting keeps its default.
    delivery_write_config linux_ebpf "$delivery_port" "lab-delivery-$mode" '"batch_max_bytes":4096' \
      '"budget_bytes":32768,"segment_bytes":8192,"max_payload_bytes":4096'
    drain_timeout=120 # the sender's default backoff reaches 30 s while the receiver is down
  else
    delivery_write_config linux_ebpf "$delivery_port" "lab-delivery-$mode"
  fi
  log "delivery: test receiver (pid $first_receiver_pid) on 127.0.0.1:$delivery_port; PKI, spool and log in $delivery_dir"
fi

# 3. Loader command.
loader_args=(
  "$smoke_bin" --confirm-host "$(hostname)" --cgroup-path "$cgroup_path"
  --workload-id "$workload_id" --synthetic-workload --format json
  --health-out "$run_dir/health.ndjson"
  --summary-out "$run_dir/summary.json" --report-out "$run_dir/capability-report.json"
  --ready-file "$ready" --duration-s "$duration"
)
if [[ $delivery -eq 1 ]]; then
  loader_args+=(--collector-id "$collector_id" --delivery-config "$delivery_dir/collector.json"
    --drain-timeout-s "$drain_timeout")
else
  loader_args+=(--events-out "$run_dir/events.ndjson")
fi
case "$mode" in
  overflow) loader_args+=(--ring-bytes 4096 --pause-consumer-ms 5000) ;;
  attach-optional) loader_args+=(--probe-object "$probe_obj" --probe-optional) ;;
  attach-required) loader_args+=(--probe-object "$probe_obj" --probe-required) ;;
esac
# privileged_command ARGS...: the loader under setpriv with CAP_BPF and CAP_PERFMON only.
privileged_command() {
  # shellcheck disable=SC2054 # the commas belong to setpriv's capability lists
  privileged=(
    sudo -- "$setpriv_bin" --reuid="$(id -u)" --regid="$(id -g)" --init-groups
    --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon
    -- "$@"
  )
}
privileged_command "${loader_args[@]}"

# latest_health: the loader's latest complete health line (a line being written is skipped).
latest_health() {
  tail -n 2 -- "$run_dir/health.ndjson" 2>/dev/null | jq -c -R 'fromjson? // empty' 2>/dev/null |
    tail -n 1
}

# health_says FILTER: whether the loader's latest complete health line satisfies the jq FILTER.
health_says() {
  latest_health | jq -e "$1" >/dev/null 2>&1
}

# wait_for_health FILTER SECONDS: waits until health_says FILTER, up to SECONDS; returns 1 then.
wait_for_health() {
  local _
  for _ in $(seq 1 $(($2 * 5))); do
    health_says "$1" && return 0
    sleep 0.2
  done
  return 1
}

# Spool-full run: after the workload, stop the receiver, wait for the spool to drop records, bring
# the receiver back, and wait until the sender delivers again and the spool takes records again.
fill_the_spool() {
  local acked
  sleep 2 # the workload's events reach the receiver
  log "stopping the receiver: the spool fills with lifecycle records while it is down"
  delivery_stop_receiver || log "the receiver did not stop cleanly"
  if wait_for_health '.loss.spool != "0" and any(.extended_degraded_reasons[]?; . == "spool_full")' 180; then
    log "the spool dropped records (health loss.spool $(latest_health | jq -r .loss.spool))"
  else
    log "the spool reported no loss within 180 s"
  fi
  # Batches acknowledged so far: delivery has resumed once the count grows.
  acked=$(latest_health | jq -r '.delivery.batches_acked // empty' 2>/dev/null)
  [[ "$acked" =~ ^[0-9]+$ ]] || { log "health reports no acknowledged batch count"; acked=0; }
  log "starting the receiver again on 127.0.0.1:$delivery_port (same log)"
  delivery_start_receiver r2 "127.0.0.1:$delivery_port" || log "the receiver did not start again"
  if wait_for_health "(.delivery.batches_acked | tonumber) > $acked
                      and (any(.extended_degraded_reasons[]?; . == \"spool_full\") | not)" 120; then
    log "the sender delivers again and the spool takes records again"
  else
    log "delivery did not resume within 120 s"
  fi
  sleep 3 # heartbeats after the loss: the loss_marker record and the spool's markers reach it
}

# 4. Watcher: once the loader reports ready, open the gate, run the control workload, then stop
#    the loader with the signal for this mode.
watch_and_drive() {
  local loader_pid="" waited=0
  while [[ ! -s "$ready" ]]; do
    [[ -e "$finished" ]] && return 0
    sleep 0.2
    waited=$((waited + 1))
    [[ "$waited" -lt 1500 ]] || { log "no ready file after 300 s; leaving the loader to its duration limit"; return 0; }
  done
  loader_pid="$(sed -n 's/^pid=//p' "$ready")"
  log "loader attached (pid $loader_pid); opening the gate"
  printf 'go\n' >"$gate"
  for _ in $(seq 1 300); do
    grep -qx 'done=1' "$manifest" 2>/dev/null && break
    sleep 0.1
  done
  grep -qx 'done=1' "$manifest" 2>/dev/null || log "workload manifest incomplete after 30 s"
  bash "$here/control-workload.sh" --manifest "$control_manifest" --runs "$true_runs" \
    --marker "$marker" >/dev/null 2>&1 || log "control workload failed"
  if [[ $outage -eq 1 ]]; then
    # The receiver went down at its crash point while the workload ran; bring it back.
    for _ in $(seq 1 100); do
      [[ -e "$delivery_dir/r1.crashed" ]] && break
      sleep 0.1
    done
    [[ -e "$delivery_dir/r1.crashed" ]] || log "the receiver did not reach its crash point"
    delivery_forget_receiver
    log "starting the receiver again on 127.0.0.1:$delivery_port (same log)"
    delivery_start_receiver r2 "127.0.0.1:$delivery_port" || log "the receiver did not start again"
    sleep 2
  fi
  [[ $spool_full -eq 1 ]] && fill_the_spool
  if [[ "$mode" == "overflow" ]]; then
    sleep 6 # past the 5 s consumer pause, so the consumer drains what the ring kept
  else
    sleep 1
  fi
  case "$mode" in
    signal) log "sending SIGTERM to the loader"; kill -TERM "$loader_pid" ;;
    sigkill | restart) log "sending SIGKILL to the loader"; kill -KILL "$loader_pid" ;;
    *) log "sending SIGINT to the loader"; kill -INT "$loader_pid" ;;
  esac
}
watch_and_drive &
watcher_pid=$!

echo
echo "Privileged loader command (CAP_BPF and CAP_PERFMON only, runs as $(id -un)):"
printf '  %q' "${privileged[@]}"
echo
echo
set +e
"${privileged[@]}" 2> >(tee "$loader_log" >&2)
loader_exit=$?
set -e
touch -- "$finished"
wait "$watcher_pid" 2>/dev/null || true
watcher_pid=""
log "loader exit status: $loader_exit"

# 5. Detach check.
sleep 1 # SIGKILL: let the kernel finish releasing the dead process's descriptors
read -r after_progs after_maps after_links < <(bpf_state)
log "after:  af_ programs=$after_progs af_ maps=$after_maps links (all)=$after_links"
detach_ok=0
if [[ "$after_progs" -eq 0 && "$after_maps" -eq 0 && "$after_links" -eq "$before_links" ]]; then
  detach_ok=1
fi

# 5b. Restart mode: the loader again, on the same spool and receiver. The workload's scope is gone,
#     so the allowlist names its cgroup ID; this run sees no workload event, only its own lifecycle
#     records and the killed run's spooled records it sends.
loader2_exit=""
detach2_ok=1
if [[ "$mode" == restart ]]; then
  ready2="$run_dir/loader-2.ready"
  loader2_args=(
    "$smoke_bin" --confirm-host "$(hostname)" --cgroup-id "$cgroup_id"
    --workload-id "$workload_id" --synthetic-workload --format json
    --health-out "$run_dir/health-2.ndjson" --summary-out "$run_dir/summary-2.json"
    --report-out "$run_dir/capability-report-2.json" --ready-file "$ready2" --duration-s 60
    --collector-id "$collector_id" --delivery-config "$delivery_dir/collector.json"
    --drain-timeout-s "$drain_timeout"
  )
  privileged_command "${loader2_args[@]}"
  (
    for _ in $(seq 1 1500); do
      [[ -s "$ready2" ]] && break
      sleep 0.2
    done
    if [[ -s "$ready2" ]]; then
      sleep 3 # at least two heartbeats of the restarted run
      log "sending SIGINT to the restarted loader"
      kill -INT "$(sed -n 's/^pid=//p' "$ready2")"
    fi
  ) &
  watcher_pid=$!
  echo
  echo "Privileged loader command, restart (CAP_BPF and CAP_PERFMON only, runs as $(id -un)):"
  printf '  %q' "${privileged[@]}"
  echo
  echo
  set +e
  "${privileged[@]}" 2> >(tee "$run_dir/loader-2.log" >&2)
  loader2_exit=$?
  set -e
  wait "$watcher_pid" 2>/dev/null || true
  watcher_pid=""
  log "restarted loader exit status: $loader2_exit"
  sleep 1
  read -r after2_progs after2_maps after2_links < <(bpf_state)
  log "after the restart: af_ programs=$after2_progs af_ maps=$after2_maps links (all)=$after2_links"
  detach2_ok=0
  if [[ "$after2_progs" -eq 0 && "$after2_maps" -eq 0 && "$after2_links" -eq "$before_links" ]]; then
    detach2_ok=1
  fi
fi

# 5c. Delivery: stop the receiver, export what its log holds, remove the keys and the stores.
delivery_exit=0
if [[ $delivery -eq 1 ]]; then
  final_receiver=r1
  [[ $outage -eq 1 || $spool_full -eq 1 ]] && final_receiver=r2
  first_receiver_exit=""
  if [[ $outage -eq 1 || $spool_full -eq 1 ]]; then
    # The first receiver ended during the run (its crash point, or the watcher's stop): reap it.
    first_receiver_exit=0
    wait "$first_receiver_pid" 2>/dev/null || first_receiver_exit=$?
  fi
  delivery_finish "$run_dir/events.ndjson" "$run_dir/lifecycle.ndjson"
  [[ -s "$delivery_dir/export-report.json" ]] &&
    cp -- "$delivery_dir/export-report.json" "$run_dir/export-report.json"
  log "delivery: receiver stopped cleanly=$delivery_receiver_clean, exported=$delivery_export_ok, keys removed=$delivery_keys_removed, stores removed=$delivery_stores_removed"
fi

# 6. Verify.
expected_exit=0
[[ "$mode" == "attach-required" ]] && expected_exit=4
[[ "$mode" == "sigkill" || "$mode" == restart ]] && expected_exit=137
check_exit=0
if [[ "$mode" == "sigkill" || "$mode" == restart ]]; then
  if [[ -e "$run_dir/summary.json" ]]; then
    log "unexpected: a summary exists after SIGKILL"
    check_exit=1
  fi
  if ! grep -qx 'done=1' "$manifest" 2>/dev/null; then
    log "workload manifest incomplete"
    check_exit=1
  fi
  scanned=("$run_dir/events.ndjson" "$run_dir/health.ndjson" "$loader_log")
  if [[ "$mode" == restart ]]; then
    scanned+=("$run_dir/lifecycle.ndjson" "$run_dir/health-2.ndjson" "$run_dir/loader-2.log"
      "$run_dir/summary-2.json" "$run_dir/capability-report-2.json")
  fi
  if grep -qF -- "$marker" "${scanned[@]}" 2>/dev/null; then
    log "privacy marker found in loader output"
    check_exit=1
  fi
  echo "$mode mode: no summary of the killed run by design; verified by exit status, detach check and marker scan" \
    >"$run_dir/check.txt"
  if [[ "$mode" == restart ]]; then
    # DC-SEN-043: the killed run's workload, judged by the lab check's killed mode from what the
    # receiver stored of the killed stream (the epoch before the restarted run's), the capability
    # report and the last health report the killed run wrote. What only a summary or sensor_stop
    # could establish is printed as a NOTE, not judged.
    killed_check_epoch=$(delivery_facts "$run_dir/summary-2.json" 2>/dev/null |
      jq -r -L "$delivery_lib_dir" 'include "decimal"; .stream_epoch | dec_decrement // "unknown"' \
        2>/dev/null) || killed_check_epoch=unknown
    killed_args=(
      --mode killed --killed-epoch "${killed_check_epoch:-unknown}"
      --events "$run_dir/events.ndjson" --lifecycle "$run_dir/lifecycle.ndjson"
      --health "$run_dir/health.ndjson" --report "$run_dir/capability-report.json"
      --expect "$expect" --manifest "$manifest" --control-manifest "$control_manifest"
      --workload-id "$workload_id" --forbid "$marker"
    )
    for file in "${scanned[@]}" "$delivery_dir"/r*.out "$delivery_dir"/r*.err \
      "$delivery_dir"/r*-summary.json; do
      [[ -e "$file" ]] && killed_args+=(--scan "$file")
    done
    set +e
    "$check_bin" "${killed_args[@]}" | tee -a "$run_dir/check.txt"
    killed_check_exit=${PIPESTATUS[0]}
    set -e
    [[ $killed_check_exit -eq 0 ]] || check_exit=1
  fi
else
  check_args=(
    --mode "$mode" --summary "$run_dir/summary.json" --events "$run_dir/events.ndjson"
    --health "$run_dir/health.ndjson" --expect "$expect" --forbid "$marker"
    --scan "$loader_log" --scan "$run_dir/capability-report.json"
  )
  # DC-VAL-004 (2026-12-21): every mode that produces events passes the workload ID, with or
  # without delivery, so the check verifies the workload object (identifier, resolution method,
  # attribution method, confidence, class) on every event. Runs before this change were judged
  # without it when they ran without delivery; their results stay as recorded, and their check
  # counts are not comparable with later runs without a note.
  if [[ "$mode" != "attach-required" ]]; then
    check_args+=(--manifest "$manifest" --control-manifest "$control_manifest"
      --workload-id "$workload_id")
  fi
  if [[ $delivery -eq 1 ]]; then
    check_args+=(--lifecycle "$run_dir/lifecycle.ndjson"
      --export-report "$run_dir/export-report.json")
    [[ $spool_full -eq 1 ]] && check_args+=(--expect-loss spool)
    for file in "$delivery_dir"/r*.out "$delivery_dir"/r*.err "$delivery_dir"/r*-summary.json; do
      [[ -e "$file" ]] && check_args+=(--scan "$file")
    done
  fi
  set +e
  "$check_bin" "${check_args[@]}" | tee "$run_dir/check.txt"
  check_exit=${PIPESTATUS[0]}
  set -e
fi

# 6b. Delivery reconciliation: the collector's account against what the receiver's log holds (the
#     export report stays in the delivery directory after the cleanup).
if [[ $delivery -eq 1 ]]; then
  delivery_report="$run_dir/delivery-check.txt"
  summary_of_last_run="$run_dir/summary.json"
  [[ "$mode" == restart ]] && summary_of_last_run="$run_dir/summary-2.json"
  facts="$(delivery_facts "$summary_of_last_run" 2>/dev/null || echo '{}')"
  expected_loss=none
  [[ $spool_full -eq 1 ]] && expected_loss=spool
  # Every line goes to the report; the verdict is whether any line is a FAIL.
  delivery_report_run "$facts" "$run_dir/lifecycle.ndjson" 1 "$final_receiver" "$expected_loss" \
    >"$delivery_report" || true
  if [[ "$mode" == restart && $delivery_export_ok -eq 1 ]]; then
    # The killed run's epoch is the one before the restarted run's, as a decimal string
    # (DC-SEN-038); "unknown" when the restarted run's epoch is not known, which fails the checks.
    killed_epoch=$(jq -r -L "$delivery_lib_dir" \
      'include "decimal"; .stream_epoch | dec_decrement // "unknown"' <<<"$facts" 2>/dev/null ||
      echo unknown)
    delivery_check_crashed "$(jq -r '.boot_id' <<<"$facts" 2>/dev/null || echo unknown)" \
      "$killed_epoch" "$run_dir/lifecycle.ndjson" >>"$delivery_report" || true
    killed_events=$(jq -r --arg epoch "$killed_epoch" \
      '[.streams[] | select(.stream_epoch == $epoch) | .events] | add // 0' \
      "$delivery_dir/export-report.json" 2>/dev/null || echo 0)
    {
      delivery_line "$(delivery_flag test "$killed_events" -ge 1)" \
        "the killed run delivered workload events before the kill ($killed_events)" "none stored" ||
        true
      delivery_line "$(delivery_flag test "$loader2_exit" = 0)" \
        "the restarted loader drained and exited 0" "exit $loader2_exit" || true
      delivery_line "$detach2_ok" "everything was detached after the restarted run" \
        "af_ programs=$after2_progs af_ maps=$after2_maps links=$after2_links" || true
    } >>"$delivery_report"
  fi
  if [[ $outage -eq 1 ]]; then
    marker_state=absent
    [[ -e "$delivery_dir/r1.crashed" ]] && marker_state=present
    settled=$(jq -r '.delivery.sender.settled_by_coverage + .delivery.sender.duplicates' \
      "$run_dir/summary.json" 2>/dev/null || echo 0)
    {
      delivery_line "$(delivery_flag test "$marker_state" = present -a "$first_receiver_exit" = 86)" \
        "the receiver crashed after storing the first batch, before its ACK (exit 86)" \
        "exit $first_receiver_exit, crash marker $marker_state" || true
      delivery_line "$(delivery_flag test "$settled" -ge 1)" \
        "the batch stored before the crash was settled by HELLO_ACK coverage or answered duplicate ($settled)" \
        "the sender settled nothing" || true
    } >>"$delivery_report"
  fi
  if [[ $spool_full -eq 1 ]]; then
    {
      delivery_check_receiver r1 || true
      delivery_check_spool_health "$run_dir/health.ndjson" || true
    } >>"$delivery_report"
  fi
  # The session-end checks (pre-merge validation plan, sections 2 and 3; delivery-sessions.jq):
  # how each receiver session ended, the ERROR codes, connection failures, the reconciliation of
  # the receivers' and the sender's sessions, the orderly stop, the injected failures and the
  # scenario's criteria; with receiver summaries of version 2, which run each session served.
  session_profile=$mode
  [[ $outage -eq 1 ]] && session_profile=receiver-outage
  [[ $spool_full -eq 1 ]] && session_profile=spool-full
  session_receivers=r1
  [[ $outage -eq 1 || $spool_full -eq 1 ]] && session_receivers="r1 r2"
  last_run_facts=null
  [[ -s "$summary_of_last_run" ]] && last_run_facts=$facts
  if [[ "$mode" == restart ]]; then
    killed_run_facts=null
    [[ -s "$run_dir/summary.json" ]] &&
      killed_run_facts="$(delivery_facts "$run_dir/summary.json" 2>/dev/null || echo '{}')"
    session_runs="[$(delivery_run_entry loader true "$loader_exit" 137 "$killed_run_facts"),$(
      delivery_run_entry restarted false "$loader2_exit" 0 "$last_run_facts")]" ||
      session_runs="[]" # unreadable runs: the first session check fails
  else
    session_runs="[$(delivery_run_entry loader false "$loader_exit" "$expected_exit" \
      "$last_run_facts")]" || session_runs="[]"
  fi
  session_exits="{}"
  [[ -n "$first_receiver_exit" ]] && session_exits="{\"r1\":$first_receiver_exit}"
  delivery_check_sessions "$session_profile" "$session_receivers" "$session_runs" \
    "$session_exits" >>"$delivery_report" || true
  if grep -q '^FAIL' "$delivery_report" || ! grep -q '^PASS' "$delivery_report"; then
    delivery_exit=1
  fi
  echo
  cat -- "$delivery_report"
fi

result="PASS"
[[ "$loader_exit" -eq "$expected_exit" && "$detach_ok" -eq 1 && "$check_exit" -eq 0 &&
  "$delivery_exit" -eq 0 && "$detach2_ok" -eq 1 ]] || result="FAIL"
{
  echo "mode=$mode"
  echo "delivery=$delivery receiver_outage=$outage spool_full=$spool_full"
  echo "result=$result"
  echo "commit=$commit"
  echo "uncommitted_paths=$dirty"
  echo "utc=$stamp"
  echo "host=$(hostname)"
  echo "architecture=$(uname -m)"
  echo "kernel=$(uname -r)"
  echo "workload_runs=$workload_runs"
  echo "loader_exit=$loader_exit expected=$expected_exit"
  [[ "$mode" == restart ]] && echo "restarted_loader_exit=$loader2_exit expected=0"
  echo "checker_exit=$check_exit"
  [[ $delivery -eq 1 ]] && echo "delivery_checks_exit=$delivery_exit"
  [[ -n "${first_receiver_exit:-}" ]] && echo "first_receiver_exit=$first_receiver_exit"
  echo "detach before: af_programs=$before_progs af_maps=$before_maps links=$before_links"
  echo "detach after:  af_programs=$after_progs af_maps=$after_maps links=$after_links"
  echo "detach_ok=$detach_ok"
  [[ "$mode" == restart ]] && echo "detach after the restart: af_programs=$after2_progs af_maps=$after2_maps links=$after2_links detach2_ok=$detach2_ok"
  if [[ -s "$run_dir/summary.json" ]]; then
    jq -c '{stop_reason, source_kind, effective_capabilities, kernel_counters, kernel_seq_gaps,
            undelivered_at_stop, last_sequence, final_state, degraded_reasons, reconciliation,
            bpf_descriptors_after_stop, delivery}' "$run_dir/summary.json"
  fi
  if [[ -s "$run_dir/summary-2.json" ]]; then
    jq -c '{restarted: {stop_reason, last_sequence, final_state, degraded_reasons, delivery}}' \
      "$run_dir/summary-2.json"
  fi
  if [[ -s "$run_dir/export-report.json" ]]; then
    jq -c '{receiver_log: {batches, records: {events: .records.events, lifecycle: .records.lifecycle},
            loss_markers: {count: .loss_markers.count, sequences: .loss_markers.sequences}, streams}}' \
      "$run_dir/export-report.json"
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
