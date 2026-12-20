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
# A step is classified by capacity-classify.jq: loss-free only when every record the kernel
# numbered was accepted by the sink and every loss counter at every stage is zero (kernel
# reservation failures of all hook groups, store and tracking failures, source drops, sequence
# gaps, undelivered records, parser, normalizer, policy, queue and sink). Loss-free is 100 %
# capture of the step's records; there is no loss threshold.
#
# Separately, capacity_pacing (capacity-pacing.jq) decides whether the load generator offered the
# requested load: a paced step is met when it issued at least target * (1 - tolerance) opens and
# its exact achieved rate is at least rate * (1 - tolerance), where the tolerance is
# --pacing-tolerance-ppm (default 1000, 0.1 %). An unmet step stops the rise like a lossy one, so a
# loss-free step is never counted as evidence for a rate the generator did not reach. A step with
# a missing or malformed counter, or a paced step without the generator's counts, is invalid and
# aborts the search for its ring and format. The search itself is capacity_search in
# capacity-lib.sh.
#
# Output: ~/agentforge-lab-runs/<utc>-capacity-sweep/sweep.json (one row per step, with the
# step's run directory) and the step directories themselves. Nothing is uploaded anywhere.
#
# Exit codes: 0 every step ran and passed its checks (loss is a result, not a failure); 1 a step
# failed its checks or produced an invalid record; 2 usage or environment refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname> [--rates 1000,5000,20000,100000] [--seconds <1..60>]
          [--rings 262144,1048576,4194304] [--formats json,pretty] [--bisect <0..5>]
          [--burst-opens <0..100000>] [--pretty-default-ring-only] [--build-dir <dir>]
          [--pacing-tolerance-ppm <0..50000>]
USAGE
}

confirm_host=""
rates="1000,5000,20000,100000"
seconds=30
rings="262144,1048576,4194304"
formats="json,pretty"
bisect=3
burst_opens=20000
pacing_tolerance_ppm=1000
pretty_default_only=1
build_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host | --rates | --seconds | --rings | --formats | --bisect | --burst-opens | --build-dir | \
      --pacing-tolerance-ppm)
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
        --pacing-tolerance-ppm) pacing_tolerance_ppm="$2" ;;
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
[[ "$pacing_tolerance_ppm" =~ ^[0-9]+$ && "$pacing_tolerance_ppm" -le 50000 ]] ||
  refuse "--pacing-tolerance-ppm is 0 to 50000"
command -v jq >/dev/null || refuse "jq not found"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
sweep_dir="$HOME/agentforge-lab-runs/$stamp-capacity-sweep"
mkdir -p -- "$HOME/agentforge-lab-runs"
mkdir -m 0700 -- "$sweep_dir"
rows="$sweep_dir/rows.ndjson"
: >"$rows"
failures=0

log() { printf '[sweep] %s\n' "$*" >&2; }

# shellcheck source=native/forge-sensor/tests/lab/capacity-lib.sh
. "$here/capacity-lib.sh"

# Runs one step in this shell (so the failure count survives), appends a row with its
# classification (capacity-classify.jq) and pacing decision (capacity-pacing.jq), and sets
# capacity_step_class (loss_free, lossy, invalid or failed), capacity_step_met (0 or 1) and
# capacity_step_achieved (the exact achieved rate).
run_step() {
  local ring="$1" format="$2" kind="$3" value="$4" out run_dir step classification pacing met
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
  capacity_step_met=0
  capacity_step_achieved=null
  if [[ "$status" -ne 0 || ! -s "$step" ]]; then
    failures=$((failures + 1))
    capacity_step_class=failed
    jq -nc --arg ring "$ring" --arg format "$format" --arg kind "$kind" --arg value "$value" \
      --arg dir "$run_dir" --arg status "$status" \
      '{ring_bytes: ($ring | tonumber), format: $format, kind: $kind, value: ($value | tonumber),
        run_dir: $dir, step_exit: ($status | tonumber), result: "failed_checks",
        classification: {class: "failed", reasons: ["the step failed its checks"], counters: null},
        pacing: null, loss_free: false}' >>"$rows"
    return 0
  fi
  classification="$(capacity_classify "$step")"
  capacity_step_class="$(jq -r .class <<<"$classification")"
  pacing="$(capacity_pacing "$step" "$pacing_tolerance_ppm")"
  met="$(capacity_pacing_met "$pacing")"
  if [[ "$met" == unknown ]]; then
    # A paced step whose load cannot be judged is not evidence for or against its rate.
    classification="$(jq -c --argjson pacing "$pacing" \
      '.class = "invalid" | .reasons += ["pacing: " + $pacing.reason]' <<<"$classification")"
    capacity_step_class=invalid
    capacity_step_met=0
  else
    capacity_step_met="$met"
  fi
  capacity_step_achieved="$(jq -c 'if has("achieved_rate_per_second_exact")
    then .achieved_rate_per_second_exact else null end' "$step")"
  jq -c --arg kind "$kind" --arg dir "$run_dir" --arg status "$status" \
    --argjson classification "$classification" --argjson pacing "$pacing" '
    {kind: $kind, run_dir: $dir, step_exit: ($status | tonumber)} + . +
    {classification: $classification, pacing: $pacing,
     loss_free: ($classification.class == "loss_free")}
    ' "$step" >>"$rows"
  if [[ "$capacity_step_class" == invalid ]]; then
    failures=$((failures + 1))
    log "step record invalid: $(jq -c .reasons <<<"$classification")"
  fi
}

# The paced step of capacity_search.
capacity_step() { run_step "$1" "$2" rate "$3"; }

IFS=',' read -r -a rate_list <<<"$rates"
IFS=',' read -r -a ring_list <<<"$rings"
IFS=',' read -r -a format_list <<<"$formats"
capacity_rates="${rate_list[*]}"
capacity_bisect="$bisect"
searches="$sweep_dir/searches.ndjson"
: >"$searches"
log "sweep directory: $sweep_dir"
log "rates=${rate_list[*]} seconds=$seconds rings=${ring_list[*]} formats=${format_list[*]} bisect=$bisect burst=$burst_opens pacing_tolerance_ppm=$pacing_tolerance_ppm"

for format in "${format_list[@]}"; do
  for ring in "${ring_list[@]}"; do
    if [[ "$format" == pretty && "$pretty_default_only" -eq 1 && "$ring" -ne 262144 ]]; then
      continue
    fi
    capacity_search "$ring" "$format"
    capacity_search_json "$ring" "$format" >>"$searches"
    log "ring=$ring format=$format: search $search_status; highest loss-free paced step $search_best per second requested ($search_best_achieved achieved); lowest lossy or unmet $search_first_bad ($search_first_bad_reason); steps: $search_steps"
    if [[ "$burst_opens" -gt 0 ]]; then
      run_step "$ring" "$format" burst "$burst_opens"
    fi
  done
done

jq -n --slurpfile steps "$rows" --slurpfile searches "$searches" --arg stamp "$stamp" \
  --arg host "$(hostname)" --arg kernel "$(uname -r)" --arg arch "$(uname -m)" \
  --arg seconds "$seconds" --arg tolerance "$pacing_tolerance_ppm" \
  --arg commit "$(git -C "$here" rev-parse HEAD 2>/dev/null || echo unknown)" '
  {schema: "agentforge.sensor.lab_capacity_sweep", schema_version: "1.2", started_utc: $stamp,
   commit: $commit, host: $host, kernel: $kernel, architecture: $arch,
   seconds_per_paced_step: ($seconds | tonumber),
   pacing_tolerance_ppm: ($tolerance | tonumber),
   note: "Measurement only. Indicative until it meets the DC-SEN-020 benchmark method. The workload and the sensor share the guest'"'"'s two vCPUs.",
   searches: $searches, steps: $steps}' >"$sweep_dir/sweep.json"
log "summary: $sweep_dir/sweep.json"
jq -r '.searches[] | [.format, .ring_bytes, .status, .highest_loss_free_requested_per_second,
  .highest_loss_free_achieved_per_second, .lowest_lossy_or_unmet_requested_per_second,
  .lowest_lossy_or_unmet_reason] | map(tostring) | @tsv' "$sweep_dir/sweep.json" |
  column -t -N format,ring,search,best_requested,best_achieved,first_bad,reason >&2 || true
jq -r '.steps[] | [.format, .ring_bytes, .kind, (.requested_rate_per_second // .value // .burst_opens),
  .offered_opens, .achieved_rate_per_second_exact, (.pacing.met | tostring),
  .records_numbered_by_kernel, .file_records_emitted_by_kernel, .file_records_lost_in_kernel,
  .queue_dropped, .records_accepted_by_sink, .classification.class] | map(tostring) | @tsv' \
  "$sweep_dir/sweep.json" |
  column -t -N format,ring,kind,requested,offered,achieved,paced,numbered,emitted,lost_kernel,queue_dropped,sink_accepted,class >&2 || true
[[ "$failures" -eq 0 ]] || { log "$failures step(s) failed their checks or produced an invalid record"; exit 1; }
exit 0
