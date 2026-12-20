# shellcheck shell=bash
# Classification and adaptive rate search of the Phase 1D capacity sweep (DC-SEN-023). Sourced
# by run-capacity.sh and by capacity-lib.test.sh; it runs nothing privileged itself. Written for
# bash 3.2 as well (the macOS shell runs the tests), so no associative arrays or namerefs.
#
# Fix of 422ac47: the sweep compared decimal-string counters with the number 0, so every step was
# marked lossy and the search went downward from the first rate. Fix of 60fb75a: jq's `//` turned
# the generator's met flag false into null, then into true, so the search gated on loss only;
# pacing is now decided by capacity_pacing from exact counts. Both sweeps and their records are
# preserved as evidence (docs/evidence/phase-1d/).

capacity_lib_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

# capacity_classify <capacity-step.json>: prints the classification as one JSON line
# ({class, reasons, counters}); class is loss_free, lossy or invalid. A file that is missing or
# not valid JSON is invalid.
capacity_classify() {
  local step="$1" out
  if [[ ! -s "$step" ]] || ! out="$(jq -c -f "$capacity_lib_dir/capacity-classify.jq" "$step" 2>/dev/null)" ||
    [[ -z "$out" ]]; then
    printf '%s\n' '{"class":"invalid","reasons":["step record missing or not valid JSON"],"counters":null}'
    return 0
  fi
  printf '%s\n' "$out"
}

# capacity_pacing <capacity-step.json> <tolerance ppm>: prints the pacing decision as one JSON
# line (capacity-pacing.jq): met true or false for a paced step, true and not applicable for a
# burst, null when the record lacks the counts (or is missing or not JSON), which the sweep
# treats as an invalid record. Pacing is not capture: see capacity-pacing.jq.
capacity_pacing() {
  local step="$1" tolerance="$2" out
  if [[ ! "$tolerance" =~ ^[0-9]+$ ]] || [[ "$tolerance" -gt 50000 ]]; then
    printf '%s\n' '{"applicable":true,"met":null,"reason":"tolerance is not 0 to 50000 ppm"}'
    return 0
  fi
  if [[ ! -s "$step" ]] || ! out="$(jq -c --argjson tolerance_ppm "$tolerance" \
    -f "$capacity_lib_dir/capacity-pacing.jq" "$step" 2>/dev/null)" || [[ -z "$out" ]]; then
    printf '%s\n' '{"applicable":true,"met":null,"reason":"step record missing or not valid JSON"}'
    return 0
  fi
  printf '%s\n' "$out"
}

# capacity_pacing_met <pacing JSON>: prints 1 when met is true, 0 when it is false and unknown
# otherwise (null, missing, not a boolean or not JSON). No `//`: false must stay false.
capacity_pacing_met() {
  local out
  out="$(jq -r 'if .met == true then "1" elif .met == false then "0" else "unknown" end' \
    <<<"$1" 2>/dev/null)" || out=unknown
  case "$out" in
    0 | 1) printf '%s\n' "$out" ;;
    *) printf '%s\n' unknown ;;
  esac
}

# capacity_search <ring> <format>
#
# Inputs (variables): capacity_rates, the ascending paced rates separated by spaces;
# capacity_bisect, the bisection steps (0 to 5). The caller defines capacity_step <ring>
# <format> <rate>, which runs or simulates one paced step and sets capacity_step_class
# (loss_free, lossy, invalid or failed), capacity_step_met (1 when the workload reached the
# requested rate) and capacity_step_achieved (the achieved rate per second, or "null").
#
# The search runs the rates in ascending order while each step is loss-free and met its rate;
# the first lossy or unmet step stops it, and the search then bisects between the highest good
# rate (0 when there is none) and that step. An invalid or failed step aborts the search for
# this ring and format: it is never evidence for or against a rate.
#
# Outputs (variables): search_status (no_loss_up_to_highest_rate, bounded or aborted),
# search_best and search_best_achieved (the highest requested rate that was loss-free and met,
# with its achieved rate; 0 and null when none), search_first_bad and search_first_bad_reason
# (the lowest requested rate seen lossy or unmet, and why; 0 and "" when none), search_abort_rate
# and search_abort_class (the step that aborted the search), and search_steps (the requested
# rates in the order they ran).
capacity_search() {
  local ring="$1" format="$2" rate low high mid i
  : "${capacity_rates:?capacity_rates is not set}" "${capacity_bisect:?capacity_bisect is not set}"
  search_status=""
  search_best=0
  search_best_achieved=null
  search_first_bad=0
  search_first_bad_reason=""
  search_abort_rate=0
  search_abort_class=""
  search_steps=""

  for rate in $capacity_rates; do
    _capacity_run "$ring" "$format" "$rate"
    case "$_capacity_verdict" in
      good)
        search_best="$rate"
        search_best_achieved="$capacity_step_achieved"
        ;;
      bad)
        search_first_bad="$rate"
        search_first_bad_reason="$_capacity_reason"
        break
        ;;
      *)
        search_status=aborted
        search_abort_rate="$rate"
        search_abort_class="$capacity_step_class"
        return 0
        ;;
    esac
  done
  if [[ "$search_first_bad" -eq 0 ]]; then
    search_status=no_loss_up_to_highest_rate
    return 0
  fi

  low="$search_best"
  high="$search_first_bad"
  i=0
  while [[ "$i" -lt "$capacity_bisect" ]]; do
    i=$((i + 1))
    mid=$(((low + high) / 2))
    [[ "$mid" -gt "$low" && "$mid" -lt "$high" ]] || break
    _capacity_run "$ring" "$format" "$mid"
    case "$_capacity_verdict" in
      good)
        low="$mid"
        search_best="$mid"
        search_best_achieved="$capacity_step_achieved"
        ;;
      bad)
        high="$mid"
        search_first_bad="$mid"
        search_first_bad_reason="$_capacity_reason"
        ;;
      *)
        search_status=aborted
        search_abort_rate="$mid"
        search_abort_class="$capacity_step_class"
        return 0
        ;;
    esac
  done
  search_status=bounded
}

# Runs one step through the caller's capacity_step and sets _capacity_verdict (good, bad or
# abort) and _capacity_reason (lossy, unmet_rate or lossy_and_unmet for bad steps).
_capacity_run() {
  capacity_step_class=""
  capacity_step_met=0
  capacity_step_achieved=null
  capacity_step "$1" "$2" "$3"
  search_steps="${search_steps:+$search_steps }$3"
  _capacity_reason=""
  case "$capacity_step_class" in
    loss_free)
      if [[ "$capacity_step_met" == 1 ]]; then
        _capacity_verdict=good
      else
        _capacity_verdict=bad
        _capacity_reason=unmet_rate
      fi
      ;;
    lossy)
      _capacity_verdict=bad
      if [[ "$capacity_step_met" == 1 ]]; then
        _capacity_reason=lossy
      else
        _capacity_reason=lossy_and_unmet
      fi
      ;;
    *)
      _capacity_verdict=abort
      ;;
  esac
}

# capacity_search_json <ring> <format>: the outputs of the last capacity_search as one JSON line.
capacity_search_json() {
  jq -nc --arg ring "$1" --arg format "$2" --arg status "$search_status" \
    --arg best "$search_best" --arg best_achieved "$search_best_achieved" \
    --arg first_bad "$search_first_bad" --arg reason "$search_first_bad_reason" \
    --arg abort_rate "$search_abort_rate" --arg abort_class "$search_abort_class" \
    --arg steps "$search_steps" '
    {ring_bytes: ($ring | tonumber), format: $format, status: $status,
     highest_loss_free_requested_per_second: ($best | tonumber),
     highest_loss_free_achieved_per_second: ($best_achieved | fromjson),
     lowest_lossy_or_unmet_requested_per_second: ($first_bad | tonumber),
     lowest_lossy_or_unmet_reason: (if $reason == "" then null else $reason end),
     aborted_at_requested_per_second: (if $abort_rate == "0" then null else ($abort_rate | tonumber) end),
     aborted_step_class: (if $abort_class == "" then null else $abort_class end),
     requested_rates_in_order: ($steps | split(" ") | map(select(length > 0) | tonumber))}'
}
