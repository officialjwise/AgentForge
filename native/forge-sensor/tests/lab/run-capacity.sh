#!/usr/bin/env bash
# Phase 1D delivery-capacity sweep (DC-SEN-023, DEC-1C-31, DEC-1D-08). Runs on agentforge-lab
# only, as the non-root lab user, in an interactive terminal (ssh -t agentforge-lab ...).
#
# For each ring size and output format it runs run-file-net.sh --mode file-net-capacity at
# rising offered rates (open and close pairs of one synthetic file, paced), stops at the first
# step with loss at any stage, bisects between the highest loss-free step and that step, then runs
# one unpaced burst. Every step is one separate loader run with the Phase 1B and 1C privileges
# (CAP_BPF and CAP_PERFMON only, through run-file-net.sh, which prints each privileged command
# before sudo asks for the password). Measurement only: no default is changed by this script.
#
# A step is loss-free when the kernel lost no record (rb_reserve_failed), the queue dropped none
# and the sink rejected none. A step whose workload could not reach the requested rate is
# recorded as such and is not counted as evidence for that rate.
#
# Output: ~/agentforge-lab-runs/<utc>-capacity-sweep/sweep.json (one row per step, with the
# step's run directory) and the step directories themselves. Nothing is uploaded anywhere.
#
# Exit codes: 0 every step ran and passed its checks (loss is a result, not a failure); 1 a step
# failed its checks; 2 usage or environment refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname> [--rates 1000,5000,20000,100000] [--seconds <1..60>]
          [--rings 262144,1048576,4194304] [--formats json,pretty] [--bisect <0..5>]
          [--burst-opens <0..100000>] [--pretty-default-ring-only] [--build-dir <dir>]
USAGE
}

confirm_host=""
rates="1000,5000,20000,100000"
seconds=30
rings="262144,1048576,4194304"
formats="json,pretty"
bisect=3
burst_opens=20000
pretty_default_only=1
build_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host | --rates | --seconds | --rings | --formats | --bisect | --burst-opens | --build-dir)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      case "$1" in
        --confirm-host) confirm_host="$2" ;;
        --rates) rates="$2" ;;
        --seconds) seconds="$2" ;;
        --rings) rings="$2" ;;
        --formats) formats="$2" ;;
        --bisect) bisect="$2" ;;
        --burst-opens) burst_opens="$2" ;;
        --build-dir) build_args=(--build-dir "$2") ;;
      esac
      shift 2
      ;;
    --pretty-all-rings) pretty_default_only=0; shift ;;
    --pretty-default-ring-only) pretty_default_only=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done

refuse() {
  echo "run-capacity: refusing: $*" >&2
  exit 2
}
[[ "$(uname -s)" == "Linux" ]] || refuse "not Linux; run it inside agentforge-lab"
[[ -n "$confirm_host" && "$confirm_host" == "$(hostname)" ]] ||
  refuse "--confirm-host must equal this machine's hostname"
[[ "$(id -u)" -ne 0 ]] || refuse "run as the non-root lab user"
[[ -t 0 ]] || refuse "needs an interactive terminal for sudo (use ssh -t)"
[[ "$rates" =~ ^[0-9]+(,[0-9]+)*$ ]] || refuse "--rates is a comma-separated list of numbers"
[[ "$rings" =~ ^[0-9]+(,[0-9]+)*$ ]] || refuse "--rings is a comma-separated list of numbers"
[[ "$formats" =~ ^(json|pretty)(,(json|pretty))*$ ]] || refuse "--formats is json and/or pretty"
[[ "$seconds" =~ ^[0-9]+$ && "$seconds" -ge 1 && "$seconds" -le 60 ]] || refuse "--seconds is 1 to 60"
[[ "$bisect" =~ ^[0-5]$ ]] || refuse "--bisect is 0 to 5"
[[ "$burst_opens" =~ ^[0-9]+$ && "$burst_opens" -le 100000 ]] || refuse "--burst-opens is 0 to 100000"
command -v jq >/dev/null || refuse "jq not found"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
sweep_dir="$HOME/agentforge-lab-runs/$stamp-capacity-sweep"
mkdir -p -- "$HOME/agentforge-lab-runs"
mkdir -m 0700 -- "$sweep_dir"
rows="$sweep_dir/rows.ndjson"
: >"$rows"
failures=0

log() { printf '[sweep] %s\n' "$*" >&2; }

# Runs one step in this shell (so the failure count survives), appends a row and sets
# step_loss_free and step_met (0 or 1).
run_step() {
  local ring="$1" format="$2" kind="$3" value="$4" out run_dir step
  local step_args=(--confirm-host "$confirm_host" --mode file-net-capacity --ring-bytes "$ring"
    --format "$format" "${build_args[@]}")
  if [[ "$kind" == burst ]]; then
    step_args+=(--burst-opens "$value")
  else
    step_args+=(--rate "$value" --seconds "$seconds")
  fi
  log "step: ring=$ring format=$format $kind=$value"
  out="$sweep_dir/step-$(date -u +%H%M%S)-$ring-$format-$kind-$value.log"
  set +e
  bash "$here/run-file-net.sh" "${step_args[@]}" 2>&1 | tee "$out" >&2
  local status=${PIPESTATUS[0]}
  set -e
  run_dir="$(sed -n 's/^\[harness\] run directory: //p' "$out" | head -n 1)"
  step="$run_dir/capacity-step.json"
  if [[ "$status" -ne 0 || ! -s "$step" ]]; then
    failures=$((failures + 1))
    jq -nc --arg ring "$ring" --arg format "$format" --arg kind "$kind" --arg value "$value" \
      --arg dir "$run_dir" --arg status "$status" \
      '{ring_bytes: ($ring | tonumber), format: $format, kind: $kind, value: ($value | tonumber),
        run_dir: $dir, step_exit: ($status | tonumber), result: "failed_checks"}' >>"$rows"
    step_loss_free=0
    step_met=0
    return 0
  fi
  # The counters are 64-bit decimal strings in capacity-step.json: compare them as numbers. A
  # string compared with the number 0 is never equal, which marked every step lossy at 422ac47.
  local loss_free_jq='(.file_records_lost_in_kernel | tonumber) == 0 and
    (.kernel_seq_gaps | tonumber) == 0 and (.queue_dropped | tonumber) == 0 and
    (.sink_rejected | tonumber) == 0 and
    (.file_records_delivered | tonumber) == (.file_records_stored | tonumber)'
  jq -c --arg kind "$kind" --arg dir "$run_dir" --arg status "$status" "
    {kind: \$kind, run_dir: \$dir, step_exit: (\$status | tonumber)} + . +
    {loss_free: ($loss_free_jq)}
    " "$step" >>"$rows"
  step_loss_free="$(jq -r "if ($loss_free_jq) then 1 else 0 end" "$step")"
  step_met="$(jq -r 'if (.workload_met_requested_rate // true) then 1 else 0 end' "$step")"
}
step_loss_free=0
step_met=0

IFS=',' read -r -a rate_list <<<"$rates"
IFS=',' read -r -a ring_list <<<"$rings"
IFS=',' read -r -a format_list <<<"$formats"
log "sweep directory: $sweep_dir"
log "rates=${rate_list[*]} seconds=$seconds rings=${ring_list[*]} formats=${format_list[*]} bisect=$bisect burst=$burst_opens"

for format in "${format_list[@]}"; do
  for ring in "${ring_list[@]}"; do
    if [[ "$format" == pretty && "$pretty_default_only" -eq 1 && "$ring" -ne 262144 ]]; then
      continue
    fi
    best=0
    first_loss=0
    for rate in "${rate_list[@]}"; do
      run_step "$ring" "$format" rate "$rate"
      if [[ "$step_loss_free" -eq 1 && "$step_met" -eq 1 ]]; then
        best="$rate"
      else
        first_loss="$rate"
        break
      fi
    done
    if [[ "$first_loss" -gt 0 ]]; then
      low="$best"
      high="$first_loss"
      for _ in $(seq 1 "$bisect"); do
        mid=$(((low + high) / 2))
        [[ "$mid" -gt "$low" && "$mid" -lt "$high" ]] || break
        run_step "$ring" "$format" rate "$mid"
        if [[ "$step_loss_free" -eq 1 && "$step_met" -eq 1 ]]; then
          low="$mid"
        else
          high="$mid"
        fi
      done
      best="$low"
    fi
    log "ring=$ring format=$format: highest loss-free paced step $best per second (first step with loss or unmet rate: $([[ "$first_loss" -gt 0 ]] && echo "$first_loss" || echo none))"
    if [[ "$burst_opens" -gt 0 ]]; then
      run_step "$ring" "$format" burst "$burst_opens"
    fi
  done
done

jq -s --arg stamp "$stamp" --arg host "$(hostname)" --arg kernel "$(uname -r)" --arg arch "$(uname -m)" \
  --arg seconds "$seconds" '
  {schema: "agentforge.sensor.lab_capacity_sweep", schema_version: "1.0", started_utc: $stamp,
   host: $host, kernel: $kernel, architecture: $arch, seconds_per_paced_step: ($seconds | tonumber),
   note: "Measurement only. Indicative until it meets the DC-SEN-020 benchmark method. The workload and the sensor share the guest'"'"'s two vCPUs.",
   steps: .}' "$rows" >"$sweep_dir/sweep.json"
log "summary: $sweep_dir/sweep.json"
jq -r '.steps[] | [.format, .ring_bytes, .kind, (.requested_rate_per_second // .value // .burst_opens),
  .offered_opens, .achieved_rate_per_second, .file_records_delivered, .file_records_lost_in_kernel,
  .queue_dropped, .loss_free] | @tsv' "$sweep_dir/sweep.json" |
  column -t -N format,ring,kind,requested,offered,achieved,delivered,lost_kernel,queue_dropped,loss_free >&2 || true
[[ "$failures" -eq 0 ]] || { log "$failures step(s) failed their checks"; exit 1; }
exit 0
