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
# Clock and pause guard (pre-registration section 3, clock-guard.py): it runs on the Mac, which this
# script cannot reach, so the script asks. Before and after each repetition it prints one line
#   [pilot-clock] request number=<n> phase=<before|after> attempt=<1|2> run_dir=<dir> answer=<file>
# and waits for the Mac to put the answer file there (one connection, nothing during a repetition):
#   {"number": <n>, "phase": "<phase>", "run_dir": "<dir>", "verdict": "pass"|"fail", ...}
# For "before", run_dir is the pilot directory and "pass" means that the snapshot was taken; for
# "after" it is the repetition's run directory and "pass" is the guard's judgement over both
# snapshots. An answer with another number, phase or directory is not taken. Without an answer the
# request is repeated once; then, or after a "fail", the series stops (stopped_clock_guard). A
# repetition with a failed or missing judgement is invalid with the reason clock_guard.
#
# Host samples (pre-registration section 3, "Host"): for the time of the series pilot-records.py writes
# the guest's CPU counters, pressure and load to host-lab.ndjson every 10 s, and vmstat to vmstat.txt.
#
# Output: ~/agentforge-lab-runs/<utc>-capacity-pilot/ with series.json (the header, written before
# the first repetition), rows.ndjson (one row per repetition, written when it ends) and pilot.json
# (header, plan, rows, cells and status), and the step directories. pilot.json is written however
# the series ends: complete, stopped_failed, stopped_disk, stopped_clock_guard or interrupted (a
# signal, or this script failing). After a kill that no script survives, series.json and
# rows.ndjson hold the same facts. Nothing is uploaded.
#
# --purpose pilot runs only with the pre-registered values and a clean checkout; --purpose
# rehearsal takes other values, is marked in every row and never counts as a pilot repetition.
#
# Exit codes: 0 the series completed (every row is in pilot.json); 1 the series stopped; 2 usage or
# environment refusal.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/capacity-pilot-lib.sh
. "$here/capacity-pilot-lib.sh"

usage() {
  cat >&2 <<USAGE
usage: $0 --confirm-host <hostname> --purpose pilot|rehearsal [--rates 1000,2500,6000] [--rounds 5] [--seconds <1..60>]
          [--ring-bytes 4194304] [--max-extra <0..9>] [--pacing-tolerance-ppm <0..50000>]
          [--min-free-bytes <bytes>] [--build-dir <dir>] [--clock-timeout-s <1..600>]
       $0 --plan [--rates 1000,2500,6000] [--rounds 5]
USAGE
}

confirm_host=""
purpose=""
clock_timeout_s=120
build_dir="$(cd -- "$here/../../../.." && pwd)/build/linux-integration"
rates="1000,2500,6000"
rounds=5
seconds=60
ring_bytes=4194304
max_extra=2
pacing_tolerance_ppm=1000
min_free_bytes=2147483648
plan_only=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-host | --purpose | --clock-timeout-s | --rates | --rounds | --seconds | --ring-bytes | --max-extra | \
      --pacing-tolerance-ppm | --min-free-bytes | --build-dir)
      [[ $# -ge 2 ]] || { usage; exit 2; }
      case "$1" in
        --confirm-host) confirm_host="$2" ;;
        --purpose) purpose="$2" ;;
        --clock-timeout-s) clock_timeout_s="$2" ;;
        --rates) rates="$2" ;;
        --rounds) rounds="$2" ;;
        --seconds) seconds="$2" ;;
        --ring-bytes) ring_bytes="$2" ;;
        --max-extra) max_extra="$2" ;;
        --pacing-tolerance-ppm) pacing_tolerance_ppm="$2" ;;
        --min-free-bytes) min_free_bytes="$2" ;;
        --build-dir) build_dir="$2" ;;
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
[[ "$clock_timeout_s" =~ ^[1-9][0-9]{0,2}$ && "$clock_timeout_s" -le 600 ]] ||
  refuse "--clock-timeout-s is 1 to 600"
command -v jq >/dev/null || refuse "jq not found"
command -v sha256sum >/dev/null || refuse "sha256sum not found"
command -v python3 >/dev/null || refuse "python3 not found"
commit="$(git -C "$here" rev-parse HEAD 2>/dev/null || echo unknown)"
uncommitted="$(git -C "$here" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
case "$purpose" in
  pilot)
    [[ "$rates/$rounds/$seconds/$ring_bytes/$max_extra/$pacing_tolerance_ppm/$min_free_bytes/$clock_timeout_s" == \
      "1000,2500,6000/5/60/4194304/2/1000/2147483648/120" ]] ||
      refuse "--purpose pilot runs with the pre-registered values only (section 3)"
    [[ "$commit" != unknown && "$uncommitted" -eq 0 ]] ||
      refuse "--purpose pilot needs a clean checkout of the pilot's commit"
    ;;
  rehearsal) ;;
  *) refuse "--purpose is pilot or rehearsal" ;;
esac

# shellcheck source=native/forge-sensor/tests/lab/capacity-lib.sh
. "$here/capacity-lib.sh"

# The programs a repetition runs, by digest: at the start and again at the end of the series.
programs_json() {
  local file digest out="{}"
  for file in linux/forge_sensor_smoke linux/af_lab_workload forge_sensor_lab_check \
    receiver/forge-sensor-test-receiver receiver/forge-sensor-receiver-export tls/forge-dev-pki; do
    digest="$(sha256sum -- "$build_dir/native/forge-sensor/$file" 2>/dev/null | cut -d ' ' -f 1)" || return 1
    [[ "$digest" =~ ^[0-9a-f]{64}$ ]] || return 1
    out="$(jq -c --arg name "${file##*/}" --arg digest "$digest" '. + {($name): $digest}' <<<"$out")" || return 1
  done
  printf '%s\n' "$out"
}
programs_start="$(programs_json)" || refuse "a program is missing in $build_dir; build it first"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
pilot_dir="$HOME/agentforge-lab-runs/$stamp-capacity-pilot"
mkdir -p -- "$HOME/agentforge-lab-runs"
mkdir -m 0700 -- "$pilot_dir"
mkdir -m 0700 -- "$pilot_dir/clock"
rows="$pilot_dir/rows.ndjson"
# A line before each repetition runs, a row after it: a start without a row is the repetition that an
# interruption cut off, whatever ended the driver.
starts="$pilot_dir/starts.ndjson"
: >"$rows"
: >"$starts"
capacity_pilot_plan "$rates" "$rounds" >"$pilot_dir/plan.txt"
jq -n --rawfile plan "$pilot_dir/plan.txt" --arg stamp "$stamp" --arg purpose "$purpose" \
  --arg host "$(hostname)" --arg kernel "$(uname -r)" --arg arch "$(uname -m)" \
  --arg rates "$rates" --arg rounds "$rounds" --arg seconds "$seconds" --arg ring "$ring_bytes" \
  --arg max_extra "$max_extra" --arg tolerance "$pacing_tolerance_ppm" --arg min_free "$min_free_bytes" \
  --arg clock_timeout "$clock_timeout_s" --arg commit "$commit" --arg uncommitted "$uncommitted" \
  --argjson programs "$programs_start" '
  {schema: "agentforge.sensor.lab_capacity_pilot", schema_version: "1.1", purpose: $purpose,
   started_utc: $stamp, commit: $commit, uncommitted_paths: ($uncommitted | tonumber),
   host: $host, kernel: $kernel, architecture: $arch,
   rates: ($rates | split(",") | map(tonumber)), rounds: ($rounds | tonumber),
   seconds_per_repetition: ($seconds | tonumber), ring_bytes: ($ring | tonumber),
   max_extra_per_cell: ($max_extra | tonumber), pacing_tolerance_ppm: ($tolerance | tonumber),
   min_free_bytes: ($min_free | tonumber), clock_timeout_s: ($clock_timeout | tonumber),
   programs_start: $programs,
   plan: [$plan | split("\n")[] | select(length > 0) | split(" ") |
          {round: .[0], rate: (.[1] | tonumber), configuration: .[2]}],
   note: "Pilot repetitions set the repetition and escalation rules; they are never pooled into the capacity curves (methodology 7.1). A rehearsal is never a pilot repetition."}' \
  >"$pilot_dir/series.json"

log() { printf '[pilot] %s\n' "$*" >&2; }

# From here on every command's failure is handled where it happens: errexit would end the series
# without its summary. pilot.json is written on every exit, "interrupted" unless the series ended.
set +e
pilot_status=interrupted
summary_written=0
samplers=()
sampler=""
start_sampler() {
  python3 -I "$here/pilot-records.py" sample --out-dir "$pilot_dir" </dev/null >/dev/null 2>>"$pilot_dir/sampler.err" &
  sampler=$!
  samplers+=("$sampler")
}
stop_samplers() {
  [[ ${#samplers[@]} -gt 0 ]] || return 0
  kill -TERM "${samplers[@]}" 2>/dev/null
  wait "${samplers[@]}" 2>/dev/null
  samplers=()
}
write_summary() {
  [[ "$summary_written" -eq 0 ]] || return 0
  stop_samplers
  local programs_end
  [[ "$pilot_status" != running ]] || pilot_status=interrupted
  programs_end="$(programs_json)" || programs_end=null
  capacity_pilot_cells_json >"$pilot_dir/cells.ndjson"
  jq -n --slurpfile series "$pilot_dir/series.json" --slurpfile rows "$rows" \
    --slurpfile cells "$pilot_dir/cells.ndjson" --slurpfile starts "$starts" --arg status "$pilot_status" \
    --arg reason "$stop_reason" --arg finished "$(date -u +%Y%m%dT%H%M%SZ)" \
    --argjson programs "$programs_end" '
    $series[0] + {status: $status, stop_reason: (if $reason == "" then null else $reason end),
     finished_utc: $finished, programs_end: $programs,
     programs_unchanged: ($programs == $series[0].programs_start), cells: $cells,
     unfinished: ([$starts[] | select(.number as $n | all($rows[]; .number != $n))] | first), rows: $rows}' \
    >"$pilot_dir/pilot.json.tmp" &&
    mv -- "$pilot_dir/pilot.json.tmp" "$pilot_dir/pilot.json" && summary_written=1
}
stop_reason=""
# A lost connection hangs up twice, once for the connection and once when the login shell ends: after the
# first signal nothing may cut the summary off.
# shellcheck disable=SC2317,SC2329 # called by the traps
stopped_by() {
  trap '' HUP INT TERM
  stop_reason="signal $1"
  exit 1
}
trap 'trap "" HUP INT TERM; write_summary' EXIT
trap 'stopped_by HUP' HUP
trap 'stopped_by INT' INT
trap 'stopped_by TERM' TERM

# The functions below are called by capacity_pilot_run.
free_bytes=""
# shellcheck disable=SC2317,SC2329
capacity_pilot_disk_ok() {
  free_bytes="$(df -B1 --output=avail -- "$pilot_dir" | tail -n 1 | tr -d ' ')"
  if [[ ! "$free_bytes" =~ ^[0-9]+$ || "$free_bytes" -lt "$min_free_bytes" ]]; then
    stop_reason="free space ${free_bytes:-unknown} bytes is below $min_free_bytes"
    log "$stop_reason; stopping before the next repetition"
    return 1
  fi
  # A sampler that ended costs the repetitions it missed (host_limited), not the rest of the series.
  if ! kill -0 "$sampler" 2>/dev/null; then
    log "the host sampler had ended; starting it again"
    start_sampler
  fi
}

# clock_ask <phase> <run dir>: sets clock_answer to the Mac's answer; 0 when its verdict is "pass".
# After a missing answer clock_answer says so.
repetition=0
clock_answer=null
# shellcheck disable=SC2317,SC2329
clock_ask() {
  local phase="$1" dir="$2" attempt end answer
  answer="$pilot_dir/clock/$repetition-$phase.json"
  for attempt in 1 2; do
    printf '[pilot-clock] request number=%s phase=%s attempt=%s run_dir=%s answer=%s\n' \
      "$repetition" "$phase" "$attempt" "$dir" "$answer" >&2
    end=$((SECONDS + clock_timeout_s))
    while [[ "$SECONDS" -lt "$end" ]]; do
      if [[ -s "$answer" ]] && clock_answer="$(jq -c -e --arg number "$repetition" --arg phase "$phase" \
        --arg dir "$dir" 'select(.number == ($number | tonumber) and .phase == $phase and
          .run_dir == $dir and (.verdict == "pass" or .verdict == "fail"))' "$answer" 2>/dev/null)"; then
        [[ "$(jq -r .verdict <<<"$clock_answer")" == pass ]]
        return
      fi
      sleep 0.2
    done
  done
  clock_answer="$(jq -nc --arg number "$repetition" --arg phase "$phase" --arg dir "$dir" \
    '{number: ($number | tonumber), phase: $phase, run_dir: $dir, verdict: "no_answer"}')"
  return 1
}

clock_before=null
# shellcheck disable=SC2317,SC2329
capacity_pilot_clock_before() {
  repetition=$((repetition + 1))
  clock_ask before "$pilot_dir"
  local status=$?
  clock_before="$clock_answer"
  if [[ "$status" -ne 0 ]]; then
    stop_reason="clock guard before repetition $repetition: $(jq -r .verdict <<<"$clock_before")"
    log "$stop_reason; stopping before it runs"
    return "$status"
  fi
  if ! jq -nc --arg number "$repetition" --arg round "$1" --arg rate "$2" --arg config "$3" \
    --arg utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{number: ($number | tonumber), round: $round,
      rate: ($rate | tonumber), configuration: $config, started_utc: $utc}' >>"$starts"; then
    stop_reason="repetition $repetition: its start could not be written"
    return 1
  fi
}

# shellcheck disable=SC2317,SC2329,SC2034 # the results are read by capacity_pilot_run
capacity_pilot_step() {
  local round="$1" rate="$2" config="$3" out run_dir step status classification=null pacing=null
  local reasons='[]' step_fields='{}' result clock_ok
  local step_args=(--confirm-host "$confirm_host" --mode file-net-capacity --ring-bytes "$ring_bytes"
    --format json --rate "$rate" --seconds "$seconds" --build-dir "$build_dir")
  [[ "$config" == I2 ]] && step_args+=(--delivery)
  log "repetition $repetition: round=$round rate=$rate configuration=$config purpose=$purpose"
  out="$pilot_dir/step-$(date -u +%H%M%S)-$round-$rate-$config.log"
  bash "$here/run-file-net.sh" "${step_args[@]}" 2>&1 | tee "$out" >&2
  status=${PIPESTATUS[0]}
  run_dir="$(sed -n 's/^\[harness\] run directory: //p' "$out" | head -n 1)"
  step="$run_dir/capacity-step.json"
  clock_ask after "${run_dir:-none}"
  clock_ok=$?
  if [[ "$status" -ne 0 || ! -s "$step" ]]; then
    result=failed
    reasons='["step_failed"]'
    stop_reason="repetition $repetition: the step ended with exit $status"
    [[ ! -s "$step" ]] || step_fields="$(jq -c -e 'objects' "$step" 2>/dev/null)" || step_fields='{}'
  elif ! step_fields="$(jq -c -e 'objects' "$step" 2>/dev/null)"; then
    # The step says it succeeded and left no record: the series stops, and the row says so.
    result=failed
    step_fields='{}'
    reasons='["record_unreadable"]'
    stop_reason="repetition $repetition: the step's record is not readable"
  else
    classification="$(capacity_classify "$step")"
    pacing="$(capacity_pacing "$step" "$pacing_tolerance_ppm")"
    reasons="$(jq -c -n --argjson step "$step_fields" --argjson classification "$classification" \
      --argjson pacing "$pacing" --argjson asked "{\"rate\":$rate,\"configuration\":\"$config\",\"seconds\":$seconds,\"ring_bytes\":$ring_bytes}" -f "$here/capacity-pilot-reasons.jq")" || reasons='["class_invalid"]'
    if [[ "$reasons" == "[]" ]]; then result=valid; else result=invalid; fi
  fi
  if [[ "$clock_ok" -ne 0 ]]; then
    reasons="$(jq -c '. + ["clock_guard"]' <<<"$reasons")"
    # A failed step stops the series as such; otherwise the guard does.
    if [[ "$result" != failed ]]; then
      result=clock_guard
      stop_reason="clock guard after repetition $repetition: $(jq -r .verdict <<<"$clock_answer")"
    fi
  fi
  pilot_step_reasons="$(jq -r 'join(" ")' <<<"$reasons")"
  # A row that cannot be written is a failed repetition: the series must not go on without it.
  if jq -nc --arg number "$repetition" --arg purpose "$purpose" --arg round "$round" --arg rate "$rate" \
    --arg config "$config" --arg dir "$run_dir" --arg status "$status" --arg free "$free_bytes" \
    --arg result "$([[ "$result" == clock_guard ]] && echo invalid || echo "$result")" \
    --argjson reasons "$reasons" --argjson step "$step_fields" \
    --argjson classification "$classification" --argjson pacing "$pacing" \
    --argjson before "$clock_before" --argjson after "$clock_answer" '
    $step + {number: ($number | tonumber), purpose: $purpose, round: $round, rate: ($rate | tonumber),
     configuration: $config, configuration_recorded: $step.configuration,
     run_dir: $dir, step_exit: ($status | tonumber), result: $result, invalid_reasons: $reasons,
     free_bytes_before: ($free | tonumber),
     clock_guard: {verdict: $after.verdict, before: $before, after: $after},
     classification: $classification, pacing: $pacing}' >>"$rows"; then
    pilot_step_result="$result"
  else
    stop_reason="repetition $repetition: its row could not be written"
    pilot_step_result=failed
  fi
}

log "pilot directory: $pilot_dir"
start_sampler
if command -v vmstat >/dev/null; then
  vmstat -n -t 10 </dev/null >"$pilot_dir/vmstat.txt" 2>&1 &
  samplers+=($!)
fi
log "purpose=$purpose rates=$rates rounds=$rounds seconds=$seconds ring=$ring_bytes max_extra=$max_extra pacing_tolerance_ppm=$pacing_tolerance_ppm min_free_bytes=$min_free_bytes"
capacity_pilot_run "$rates" "$rounds" "$max_extra"
run_status=$?
write_summary
log "summary: $pilot_dir/pilot.json (status $pilot_status${stop_reason:+, $stop_reason})"
jq -r '.cells[] | [.rate, .configuration, .repetitions, .valid, .invalid, .generator_limited] |
  map(tostring) | @tsv' "$pilot_dir/pilot.json" |
  column -t -N rate,configuration,repetitions,valid,invalid,generator_limited >&2 || true
[[ "$run_status" -eq 0 && "$summary_written" -eq 1 ]] || exit 1
exit 0
