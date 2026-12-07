#!/usr/bin/env bash
# Phase 1B live lab run: ForgeSensor exec/exit collection against a known synthetic workload.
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
#   smoke            complete expected event set, zero loss, control workload not observed
#   overflow         4 KiB ring buffer, consumer paused 5 s: reservation failures counted
#   signal           stopped by SIGTERM: clean detach and reconciliation
#   sigkill          loader killed with SIGKILL: no summary; the kernel must release every
#                    program, link and map when the process dies (detach check only)
#   attach-optional  an extra hook that cannot attach is marked optional: degraded, events complete
#   attach-required  the same hook marked required: start fails closed, nothing collected
#
# Outputs go to ~/agentforge-lab-runs/<utc>-<mode>/ (outside the repository): events, health,
# summary, capability report, loader log, checker output and a sanitized run summary. They are
# synthetic-workload observations; nothing is uploaded anywhere.
#
# Exit codes: 0 the run met every check for its mode; 1 a check failed; 2 usage or environment
# refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../../../.." && pwd)"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname> [--mode smoke|overflow|signal|sigkill|attach-optional|attach-required]
          [--duration <5..600 seconds>] [--expect <expectations.json>] [--build-dir <dir>]
USAGE
}

confirm_host=""
mode="smoke"
duration=20
expect="$here/expectations/exec-exit.json"
build_dir="$repo/build/linux-integration"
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
  smoke | overflow | signal | sigkill | attach-optional | attach-required) ;;
  *) usage; exit 2 ;;
esac
[[ "$duration" =~ ^[0-9]+$ && "$duration" -ge 5 && "$duration" -le 600 ]] ||
  refuse "--duration must be 5 to 600 seconds"
[[ -r "$expect" ]] || refuse "expectations file not readable: $expect"

smoke_bin="$build_dir/native/forge-sensor/linux/forge_sensor_smoke"
check_bin="$build_dir/native/forge-sensor/forge_sensor_lab_check"
probe_obj="$build_dir/native/forge-sensor/ebpf/af_attach_probe.bpf.o"
for file in "$smoke_bin" "$check_bin"; do
  [[ -x "$file" ]] || refuse "missing $file; build the linux-integration preset first"
done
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
run_dir="$HOME/agentforge-lab-runs/$stamp-$mode"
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
mkfifo -m 0600 -- "$gate"

log() { printf '[harness] %s\n' "$*"; }

workload_pid=""
watcher_pid=""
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
}
trap cleanup EXIT

commit="$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)"
dirty="$(git -C "$repo" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
log "mode=$mode commit=$commit uncommitted_paths=$dirty host=$(hostname) arch=$(uname -m) kernel=$(uname -r)"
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

# 3. Loader command.
loader_args=(
  "$smoke_bin" --confirm-host "$(hostname)" --cgroup-path "$cgroup_path"
  --workload-id "lab-exec-exit-$mode" --synthetic-workload --format json
  --events-out "$run_dir/events.ndjson" --health-out "$run_dir/health.ndjson"
  --summary-out "$run_dir/summary.json" --report-out "$run_dir/capability-report.json"
  --ready-file "$ready" --duration-s "$duration"
)
case "$mode" in
  overflow) loader_args+=(--ring-bytes 4096 --pause-consumer-ms 5000) ;;
  attach-optional) loader_args+=(--probe-object "$probe_obj" --probe-optional) ;;
  attach-required) loader_args+=(--probe-object "$probe_obj" --probe-required) ;;
esac
# shellcheck disable=SC2054 # the commas belong to setpriv's capability lists
privileged=(
  sudo -- "$setpriv_bin" --reuid="$(id -u)" --regid="$(id -g)" --init-groups
  --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon
  -- "${loader_args[@]}"
)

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
  if [[ "$mode" == "overflow" ]]; then
    sleep 6 # past the 5 s consumer pause, so the consumer drains what the ring kept
  else
    sleep 1
  fi
  case "$mode" in
    signal) log "sending SIGTERM to the loader"; kill -TERM "$loader_pid" ;;
    sigkill) log "sending SIGKILL to the loader"; kill -KILL "$loader_pid" ;;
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

# 6. Verify.
expected_exit=0
[[ "$mode" == "attach-required" ]] && expected_exit=4
[[ "$mode" == "sigkill" ]] && expected_exit=137
check_exit=0
if [[ "$mode" == "sigkill" ]]; then
  if [[ -e "$run_dir/summary.json" ]]; then
    log "unexpected: a summary exists after SIGKILL"
    check_exit=1
  fi
  if ! grep -qx 'done=1' "$manifest" 2>/dev/null; then
    log "workload manifest incomplete"
    check_exit=1
  fi
  if grep -rqF -- "$marker" "$run_dir/events.ndjson" "$run_dir/health.ndjson" "$loader_log" 2>/dev/null; then
    log "privacy marker found in loader output"
    check_exit=1
  fi
  echo "sigkill mode: no summary by design; verified by exit status, detach check and marker scan" \
    >"$run_dir/check.txt"
else
  check_args=(
    --mode "$mode" --summary "$run_dir/summary.json" --events "$run_dir/events.ndjson"
    --health "$run_dir/health.ndjson" --expect "$expect" --forbid "$marker"
    --scan "$loader_log" --scan "$run_dir/capability-report.json"
  )
  if [[ "$mode" != "attach-required" ]]; then
    check_args+=(--manifest "$manifest" --control-manifest "$control_manifest")
  fi
  set +e
  "$check_bin" "${check_args[@]}" | tee "$run_dir/check.txt"
  check_exit=${PIPESTATUS[0]}
  set -e
fi

result="PASS"
[[ "$loader_exit" -eq "$expected_exit" && "$detach_ok" -eq 1 && "$check_exit" -eq 0 ]] || result="FAIL"
{
  echo "mode=$mode"
  echo "result=$result"
  echo "commit=$commit"
  echo "uncommitted_paths=$dirty"
  echo "utc=$stamp"
  echo "host=$(hostname)"
  echo "architecture=$(uname -m)"
  echo "kernel=$(uname -r)"
  echo "workload_runs=$workload_runs"
  echo "loader_exit=$loader_exit expected=$expected_exit"
  echo "checker_exit=$check_exit"
  echo "detach before: af_programs=$before_progs af_maps=$before_maps links=$before_links"
  echo "detach after:  af_programs=$after_progs af_maps=$after_maps links=$after_links"
  echo "detach_ok=$detach_ok"
  if [[ -s "$run_dir/summary.json" ]]; then
    jq -c '{stop_reason, source_kind, effective_capabilities, kernel_counters, kernel_seq_gaps,
            undelivered_at_stop, last_sequence, final_state, degraded_reasons, reconciliation,
            bpf_descriptors_after_stop}' "$run_dir/summary.json"
  fi
} >"$run_dir/run-summary.txt"
echo
cat -- "$run_dir/run-summary.txt"
echo "guest memory and disk after the run:"
free -h
df -h /
echo
echo "RESULT: $result ($mode). Outputs: $run_dir"
[[ "$result" == "PASS" ]]
