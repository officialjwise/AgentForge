#!/usr/bin/env bash
# Capacity pilot (methodology section 7.1; docs/evidence/phase-1d-p/pilot-preregistration.md).
# Runs the pre-registered fixed points in the pre-registered interleaved order, I1 and I2, each
# repetition one run-file-net.sh --mode file-net-capacity step (with --delivery for I2), then
# repeats invalid repetitions at the end within the cap. Runs on agentforge-lab only, as the
# non-root lab user, in an interactive terminal (ssh -t agentforge-lab ...): every privileged
# command is printed by run-file-net.sh before sudo asks for the password, which the owner types.
#
# --plan prints the order and exits: it checks nothing about the environment and runs nothing,
# so it may be run anywhere, for review.
#
# A repetition is "valid" when its step passed the harness's checks, its record classifies as
# loss_free or lossy (capacity-classify.jq) and its pacing is met within the tolerance
# (capacity-pacing.jq); "invalid" when the record is invalid or the pacing is unmet or unknown;
# "failed" when the step failed its checks, which stops the series (nothing is rerun or deleted).
# Loss is a result, not a failure. Before each repetition the free space of the run directory's
# file system must be at least --min-free-bytes, or the series stops before it.
#
# Output: ~/agentforge-lab-runs/<utc>-capacity-pilot/pilot.json (plan, one row per repetition with
# its run directory, the cells and the status) and the step directories. Nothing is uploaded.
#
# Exit codes: 0 the series completed (every row is in pilot.json); 1 the series stopped (a failed
# repetition or low disk); 2 usage or environment refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/capacity-pilot-lib.sh
. "$here/capacity-pilot-lib.sh"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname> [--rates 1000,2500,6000] [--rounds 5] [--seconds <1..60>]
          [--ring-bytes 4194304] [--max-extra <0..9>] [--pacing-tolerance-ppm <0..50000>]
          [--min-free-bytes <bytes>] [--build-dir <dir>]
       $0 --plan [--rates 1000,2500,6000] [--rounds 5]
USAGE
}

confirm_host=""
rates="1000,2500,6000"
rounds=5
seconds=60
ring_bytes=4194304
max_extra=2
pacing_tolerance_ppm=1000
min_free_bytes=2147483648
plan_only=0
build_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host | --rates | --rounds | --seconds | --ring-bytes | --max-extra | \
      --pacing-tolerance-ppm | --min-free-bytes | --build-dir)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      case "$1" in
        --confirm-host) confirm_host="$2" ;;
        --rates) rates="$2" ;;
        --rounds) rounds="$2" ;;
        --seconds) seconds="$2" ;;
        --ring-bytes) ring_bytes="$2" ;;
        --max-extra) max_extra="$2" ;;
        --pacing-tolerance-ppm) pacing_tolerance_ppm="$2" ;;
        --min-free-bytes) min_free_bytes="$2" ;;
        --build-dir) build_args=(--build-dir "$2") ;;
      esac
      shift 2
      ;;
    --plan) plan_only=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done

refuse() {
  echo "run-pilot: refusing: $*" >&2
  exit 2
}

if [[ "$plan_only" -eq 1 ]]; then
  capacity_pilot_plan "$rates" "$rounds" || refuse "--rates is a comma-separated list of positive numbers and --rounds is 1 to 20"
  exit 0
fi

[[ "$(uname -s)" == "Linux" ]] || refuse "not Linux; run it inside agentforge-lab"
[[ -n "$confirm_host" && "$confirm_host" == "$(hostname)" ]] ||
  refuse "--confirm-host must equal this machine's hostname"
[[ "$(id -u)" -ne 0 ]] || refuse "run as the non-root lab user"
[[ -t 0 ]] || refuse "needs an interactive terminal for sudo (use ssh -t)"
capacity_pilot_plan "$rates" "$rounds" >/dev/null ||
  refuse "--rates is a comma-separated list of positive numbers and --rounds is 1 to 20"
[[ "$seconds" =~ ^[0-9]+$ && "$seconds" -ge 1 && "$seconds" -le 60 ]] || refuse "--seconds is 1 to 60"
case "$ring_bytes" in
  262144 | 1048576 | 4194304) ;;
  *) refuse "--ring-bytes must be 262144, 1048576 or 4194304 (DEC-1D-08)" ;;
esac
[[ "$max_extra" =~ ^[0-9]$ ]] || refuse "--max-extra is 0 to 9"
[[ "$pacing_tolerance_ppm" =~ ^[0-9]+$ && "$pacing_tolerance_ppm" -le 50000 ]] ||
  refuse "--pacing-tolerance-ppm is 0 to 50000"
[[ "$min_free_bytes" =~ ^[0-9]+$ ]] || refuse "--min-free-bytes is a number of bytes"
command -v jq >/dev/null || refuse "jq not found"

# shellcheck source=native/forge-sensor/tests/lab/capacity-lib.sh
. "$here/capacity-lib.sh"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
pilot_dir="$HOME/agentforge-lab-runs/$stamp-capacity-pilot"
mkdir -p -- "$HOME/agentforge-lab-runs"
mkdir -m 0700 -- "$pilot_dir"
rows="$pilot_dir/rows.ndjson"
: >"$rows"
capacity_pilot_plan "$rates" "$rounds" >"$pilot_dir/plan.txt"

log() { printf '[pilot] %s\n' "$*" >&2; }

capacity_pilot_disk_ok() {
  local free
  free="$(df -B1 --output=avail -- "$pilot_dir" | tail -n 1 | tr -d ' ')"
  if [[ ! "$free" =~ ^[0-9]+$ || "$free" -lt "$min_free_bytes" ]]; then
    log "free space ${free:-unknown} bytes is below $min_free_bytes; stopping before the next repetition"
    return 1
  fi
}

capacity_pilot_step() {
  local round="$1" rate="$2" config="$3" out run_dir step status classification pacing met class
  local step_args=(--confirm-host "$confirm_host" --mode file-net-capacity --ring-bytes "$ring_bytes"
    --format json --rate "$rate" --seconds "$seconds" "${build_args[@]}")
  [[ "$config" == I2 ]] && step_args+=(--delivery)
  log "repetition: round=$round rate=$rate configuration=$config"
  out="$pilot_dir/step-$(date -u +%H%M%S)-$round-$rate-$config.log"
  set +e
  bash "$here/run-file-net.sh" "${step_args[@]}" 2>&1 | tee "$out" >&2
  status=${PIPESTATUS[0]}
  set -e
  run_dir="$(sed -n 's/^\[harness\] run directory: //p' "$out" | head -n 1)"
  step="$run_dir/capacity-step.json"
  if [[ "$status" -ne 0 || ! -s "$step" ]]; then
    pilot_step_result=failed
    jq -nc --arg round "$round" --arg rate "$rate" --arg config "$config" --arg dir "$run_dir" \
      --arg status "$status" '{round: $round, rate: ($rate | tonumber), configuration: $config,
        run_dir: $dir, step_exit: ($status | tonumber), result: "failed"}' >>"$rows"
    return 0
  fi
  classification="$(capacity_classify "$step")"
  class="$(jq -r .class <<<"$classification")"
  pacing="$(capacity_pacing "$step" "$pacing_tolerance_ppm")"
  met="$(capacity_pacing_met "$pacing")"
  if [[ "$class" == invalid || "$met" != 1 ]]; then
    pilot_step_result=invalid
  else
    pilot_step_result=valid
  fi
  jq -c --arg round "$round" --arg config "$config" --arg dir "$run_dir" --arg status "$status" \
    --arg result "$pilot_step_result" --argjson classification "$classification" \
    --argjson pacing "$pacing" '
    {round: $round, rate: .requested_rate_per_second, configuration_requested: $config,
     run_dir: $dir, step_exit: ($status | tonumber), result: $result} + . +
    {classification: $classification, pacing: $pacing}' "$step" >>"$rows"
}

log "pilot directory: $pilot_dir"
log "rates=$rates rounds=$rounds seconds=$seconds ring=$ring_bytes max_extra=$max_extra pacing_tolerance_ppm=$pacing_tolerance_ppm min_free_bytes=$min_free_bytes"
set +e
capacity_pilot_run "$rates" "$rounds" "$max_extra"
run_status=$?
set -e
capacity_pilot_cells_json >"$pilot_dir/cells.ndjson"
jq -n --slurpfile rows "$rows" --slurpfile cells "$pilot_dir/cells.ndjson" \
  --rawfile plan "$pilot_dir/plan.txt" --arg stamp "$stamp" --arg status "$pilot_status" \
  --arg host "$(hostname)" --arg kernel "$(uname -r)" --arg arch "$(uname -m)" \
  --arg rates "$rates" --arg rounds "$rounds" --arg seconds "$seconds" --arg ring "$ring_bytes" \
  --arg max_extra "$max_extra" --arg tolerance "$pacing_tolerance_ppm" \
  --arg commit "$(git -C "$here" rev-parse HEAD 2>/dev/null || echo unknown)" '
  {schema: "agentforge.sensor.lab_capacity_pilot", schema_version: "1.0", started_utc: $stamp,
   commit: $commit, host: $host, kernel: $kernel, architecture: $arch, status: $status,
   rates: ($rates | split(",") | map(tonumber)), rounds: ($rounds | tonumber),
   seconds_per_repetition: ($seconds | tonumber), ring_bytes: ($ring | tonumber),
   max_extra_per_cell: ($max_extra | tonumber), pacing_tolerance_ppm: ($tolerance | tonumber),
   plan: [$plan | split("\n")[] | select(length > 0) | split(" ") |
          {round: .[0], rate: (.[1] | tonumber), configuration: .[2]}],
   note: "Pilot repetitions set the repetition and escalation rules; they are never pooled into the capacity curves (methodology 7.1).",
   cells: $cells, rows: $rows}' >"$pilot_dir/pilot.json"
log "summary: $pilot_dir/pilot.json (status $pilot_status)"
jq -r '.cells[] | [.rate, .configuration, .repetitions, .valid, .invalid, .generator_limited] |
  map(tostring) | @tsv' "$pilot_dir/pilot.json" |
  column -t -N rate,configuration,repetitions,valid,invalid,generator_limited >&2 || true
[[ "$run_status" -eq 0 ]] || exit 1
exit 0
