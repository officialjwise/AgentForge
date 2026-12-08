#!/usr/bin/env bash
# Phase 1C live lab run: ForgeSensor file and network metadata against a known synthetic
# workload (af_lab_workload: file system calls in one synthetic directory and loopback TCP
# connections it opens itself).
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
#
# No file content, network payload, argument, environment variable or credential is collected:
# five random markers (argv, environment, file name, file content, TCP payload) are planted by
# the workload and must appear in no sensor output.
#
# Outputs go to ~/agentforge-lab-runs/<utc>-<mode>/ (outside the repository). The synthetic
# directories live under /run/user/<uid>/ and are removed when the script ends. Nothing is
# uploaded anywhere.
#
# Exit codes: 0 the run met every check for its mode; 1 a check failed; 2 usage or environment
# refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../../../.." && pwd)"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname> [--mode file-net|file-net-overflow]
          [--duration <5..600 seconds>] [--expect <expectations.json>] [--build-dir <dir>]
USAGE
}

confirm_host=""
mode="file-net"
duration=30
expect="$here/expectations/file-net.json"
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
  echo "run-file-net: refusing: $*" >&2
  exit 2
}

[[ "$(uname -s)" == "Linux" ]] || refuse "not Linux; run it inside agentforge-lab"
[[ -n "$confirm_host" && "$confirm_host" == "$(hostname)" ]] ||
  refuse "--confirm-host must equal this machine's hostname"
[[ "$(id -u)" -ne 0 ]] || refuse "run as the non-root lab user; only the loader is elevated"
[[ -t 0 ]] || refuse "needs an interactive terminal for sudo (use ssh -t)"
case "$mode" in
  file-net | file-net-overflow) ;;
  *) usage; exit 2 ;;
esac
[[ "$duration" =~ ^[0-9]+$ && "$duration" -ge 5 && "$duration" -le 600 ]] ||
  refuse "--duration must be 5 to 600 seconds"
[[ -r "$expect" ]] || refuse "expectations file not readable: $expect"

smoke_bin="$build_dir/native/forge-sensor/linux/forge_sensor_smoke"
check_bin="$build_dir/native/forge-sensor/forge_sensor_lab_check"
workload_bin="$build_dir/native/forge-sensor/linux/af_lab_workload"
for file in "$smoke_bin" "$check_bin" "$workload_bin"; do
  [[ -x "$file" ]] || refuse "missing $file; build the linux-integration preset first"
done
command -v systemd-run >/dev/null || refuse "systemd-run not found"
command -v setpriv >/dev/null || refuse "setpriv not found"
command -v jq >/dev/null || refuse "jq not found"
bpftool_bin="$(command -v bpftool || true)"
[[ -n "$bpftool_bin" ]] || bpftool_bin=/usr/sbin/bpftool
[[ -x "$bpftool_bin" ]] || refuse "bpftool not found"
setpriv_bin="$(command -v setpriv)"
runtime_dir="/run/user/$(id -u)"
[[ -d "$runtime_dir" && -O "$runtime_dir" ]] || refuse "$runtime_dir is not the caller's runtime directory"

random_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
run_dir="$HOME/agentforge-lab-runs/$stamp-$mode"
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
mkfifo -m 0600 -- "$gate"

log() { printf '[harness] %s\n' "$*"; }

workload_pid=""
watcher_pid=""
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
  rm -f -- "$gate"
  case "$synthetic_dir" in
    "$runtime_dir"/af-lab-*) rm -rf -- "$synthetic_dir" ;;
  esac
}
trap cleanup EXIT

commit="$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)"
dirty="$(git -C "$repo" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
log "mode=$mode commit=$commit uncommitted_paths=$dirty host=$(hostname) arch=$(uname -m) kernel=$(uname -r)"
log "run directory: $run_dir"
log "synthetic root: $root (control: $control_root)"

# The lab redaction policy for this root: <root>/secret dropped, <root>/private prefix only, the
# rest of <root> verbatim, every other path redacted.
"$workload_bin" --root "$root" --print-policy >"$policy"
log "redaction policy: $policy ($(jq -r '.policy_version' "$policy"))"

burst=0
[[ "$mode" == "file-net-overflow" ]] && burst=400

# 1. Synthetic workload in its own transient cgroup; it blocks at the gate.
systemd-run --user --scope --quiet --collect --unit="$unit" -- \
  bash "$here/workload-file-net.sh" --gate "$gate" --pre "$pre" --helper "$workload_bin" \
  --root "$root" --manifest "$manifest" --burst "$burst" \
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

# 3. Loader command. Both hook groups are required: a failure to load or attach fails the start.
loader_args=(
  "$smoke_bin" --confirm-host "$(hostname)" --cgroup-path "$cgroup_path"
  --workload-id "lab-$mode" --synthetic-workload --format json
  --file-hooks required --network-hooks required --file-open-mode all
  --redaction-policy "$policy"
  --events-out "$run_dir/events.ndjson" --health-out "$run_dir/health.ndjson"
  --summary-out "$run_dir/summary.json" --report-out "$run_dir/capability-report.json"
  --ready-file "$ready" --duration-s "$duration"
)
case "$mode" in
  file-net) loader_args+=(--raw-capture-out "$run_dir/raw-capture.ndjson" --raw-capture-max 64) ;;
  file-net-overflow) loader_args+=(--ring-bytes 4096 --pause-consumer-ms 5000) ;;
esac
# shellcheck disable=SC2054 # the commas belong to setpriv's capability lists
privileged=(
  sudo -- "$setpriv_bin" --reuid="$(id -u)" --regid="$(id -g)" --init-groups
  --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon
  -- "${loader_args[@]}"
)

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
  log "loader attached (pid $loader_pid); opening the gate"
  printf 'go\n' >"$gate"
  for _ in $(seq 1 300); do
    [[ -s "$manifest" ]] && break
    sleep 0.1
  done
  [[ -s "$manifest" ]] || log "workload manifest missing after 30 s"
  log "running the control workload outside the allowlisted cgroup"
  AF_LAB_MARKER="$env_marker" "$workload_bin" --root "$control_root" --manifest "$control_manifest" \
    --name-marker "$name_marker" --content-marker "$content_marker" \
    --payload-marker "$payload_marker" --argv-marker "$argv_marker" \
    >"$run_dir/control.out" 2>&1 || log "control workload failed"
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
"${privileged[@]}" 2> >(tee "$loader_log" >&2)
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

# 6. Verify. The manifests are the workload's own record and are not scanned for markers; every
#    sensor output is.
check_args=(
  --mode "$mode" --summary "$run_dir/summary.json" --events "$run_dir/events.ndjson"
  --health "$run_dir/health.ndjson" --report "$run_dir/capability-report.json"
  --expect "$expect" --manifest "$manifest" --scan "$loader_log"
)
for marker in "${markers[@]}"; do
  check_args+=(--forbid "$marker")
done
if [[ "$mode" == "file-net" ]]; then
  check_args+=(--control-manifest "$control_manifest" --raw-capture "$run_dir/raw-capture.ndjson")
fi
set +e
"$check_bin" "${check_args[@]}" | tee "$run_dir/check.txt"
check_exit=${PIPESTATUS[0]}
set -e
# The markers were really used: the workload's own file is named with the name marker and holds
# the content marker.
marker_planted=0
planted_file="$root/private/p-$name_marker.txt"
if [[ -f "$planted_file" ]] && grep -qF -- "$content_marker" "$planted_file"; then
  marker_planted=1
fi

result="PASS"
[[ "$loader_exit" -eq 0 && "$detach_ok" -eq 1 && "$check_exit" -eq 0 && "$marker_planted" -eq 1 ]] || result="FAIL"
{
  echo "mode=$mode"
  echo "result=$result"
  echo "commit=$commit"
  echo "uncommitted_paths=$dirty"
  echo "utc=$stamp"
  echo "host=$(hostname)"
  echo "architecture=$(uname -m)"
  echo "kernel=$(uname -r)"
  echo "loader_exit=$loader_exit expected=0"
  echo "checker_exit=$check_exit"
  echo "markers_planted_by_workload=$marker_planted"
  echo "detach before: af_programs=$before_progs af_maps=$before_maps links=$before_links"
  echo "detach after:  af_programs=$after_progs af_maps=$after_maps links=$after_links"
  echo "detach_ok=$detach_ok"
  if [[ -s "$run_dir/summary.json" ]]; then
    jq -c '{stop_reason, source_kind, effective_capabilities, hook_groups, file_open_mode,
            redaction_policy_version, kernel_counters, kernel_groups, kernel_seq_gaps,
            undelivered_at_stop, pipeline, last_sequence, final_state, degraded_reasons,
            reconciliation, raw_capture, bpf_descriptors_after_stop}' "$run_dir/summary.json"
  fi
  if [[ -s "$run_dir/events.ndjson" ]]; then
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
echo "RESULT: $result ($mode). Outputs: $run_dir"
[[ "$result" == "PASS" ]]
