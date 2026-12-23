# shellcheck shell=bash
# shellcheck disable=SC2034 # pilot_status is read by the sourcing script and the tests
# Order and repetition rules of the capacity pilot (docs/evidence/phase-1d-p/pilot-preregistration.md
# section 3; methodology section 7.1). Sourced by run-pilot.sh and capacity-pilot.test.sh; it runs
# nothing itself: the caller defines the step and the disk check. Written for bash 3.2 as well (the
# macOS shell runs the tests), so no associative arrays or namerefs.
#
# The caller defines:
#   capacity_pilot_step <round> <rate> <configuration>
#       runs one repetition and sets pilot_step_result to valid, invalid or failed. "invalid" is a
#       repetition that is not evidence for its point (pacing outside tolerance, an unreadable or
#       inconsistent record); "failed" is a repetition the harness failed (its checks, a crash).
#   capacity_pilot_disk_ok
#       returns 0 when there is room for the next repetition.

# capacity_pilot_plan <rates> <rounds>: prints the pre-registered order, one line per repetition:
# "<round> <rate> <configuration>". <rates> is the comma-separated list of points in the order
# low, middle, high. Round r runs the points rotated to start at position r mod n (0-based), and
# within each point I1 then I2 in odd rounds, I2 then I1 in even rounds. Returns 2 on bad input.
capacity_pilot_plan() {
  local rates="$1" rounds="$2" n r i start idx
  [[ "$rates" =~ ^[1-9][0-9]*(,[1-9][0-9]*)*$ ]] || return 2
  [[ "$rounds" =~ ^[1-9][0-9]*$ && "$rounds" -le 20 ]] || return 2
  local points=()
  IFS=',' read -r -a points <<<"$rates"
  n=${#points[@]}
  for ((r = 1; r <= rounds; r++)); do
    start=$((r % n))
    for ((i = 0; i < n; i++)); do
      idx=$(((start + i) % n))
      if ((r % 2 == 1)); then
        printf '%s %s I1\n%s %s I2\n' "$r" "${points[$idx]}" "$r" "${points[$idx]}"
      else
        printf '%s %s I2\n%s %s I1\n' "$r" "${points[$idx]}" "$r" "${points[$idx]}"
      fi
    done
  done
}

# Per point and configuration ("cell"): parallel arrays, indexed by the cell's first appearance.
_pilot_cells=()
_pilot_runs=()
_pilot_valid=()
_pilot_invalid=()

# _pilot_cell_index <key>: sets _pilot_idx to the cell's index, adding the cell when new. It sets a
# variable instead of printing, because a command substitution would add the cell in a subshell.
_pilot_cell_index() {
  local key="$1" i
  for ((i = 0; i < ${#_pilot_cells[@]}; i++)); do
    if [[ "${_pilot_cells[$i]}" == "$key" ]]; then
      _pilot_idx=$i
      return 0
    fi
  done
  _pilot_cells+=("$key")
  _pilot_runs+=(0)
  _pilot_valid+=(0)
  _pilot_invalid+=(0)
  _pilot_idx=$((${#_pilot_cells[@]} - 1))
}

# _pilot_one <round> <rate> <configuration>: one repetition with its disk check; returns 1 when
# the series must stop (pilot_status says why).
_pilot_one() {
  local round="$1" rate="$2" config="$3" i
  if ! capacity_pilot_disk_ok; then
    pilot_status=stopped_disk
    return 1
  fi
  pilot_step_result=""
  capacity_pilot_step "$round" "$rate" "$config"
  _pilot_cell_index "$rate:$config"
  i=$_pilot_idx
  _pilot_runs[i]=$((${_pilot_runs[$i]} + 1))
  case "$pilot_step_result" in
    valid) _pilot_valid[i]=$((${_pilot_valid[$i]} + 1)) ;;
    invalid) _pilot_invalid[i]=$((${_pilot_invalid[$i]} + 1)) ;;
    *)
      # "failed", or a step that set nothing: the series stops; nothing is rerun or deleted.
      pilot_status=stopped_failed
      return 1
      ;;
  esac
  return 0
}

# capacity_pilot_run <rates> <rounds> <max extra per cell>: runs the plan, then repeats each
# cell's invalid repetitions at the end, at most <max extra> times per cell (an invalid extra
# counts as invalid again). Sets pilot_status to complete, stopped_failed, stopped_disk or
# bad_input. Returns 0 only when complete. Cells are reported by capacity_pilot_cells_json.
capacity_pilot_run() {
  local rates="$1" rounds="$2" max_extra="$3" plan round rate config i k want
  _pilot_cells=()
  _pilot_runs=()
  _pilot_valid=()
  _pilot_invalid=()
  pilot_status=bad_input
  [[ "$max_extra" =~ ^[0-9]$ ]] || return 2
  plan="$(capacity_pilot_plan "$rates" "$rounds")" || return 2
  pilot_status=running
  while read -r round rate config; do
    _pilot_one "$round" "$rate" "$config" || return 1
  done <<<"$plan"
  # Extras, in the order the cells first appeared; the count to repeat is fixed after the plan.
  local n=${#_pilot_cells[@]} extras=()
  for ((i = 0; i < n; i++)); do
    want=${_pilot_invalid[$i]}
    ((want > max_extra)) && want=$max_extra
    extras+=("$want")
  done
  for ((i = 0; i < n; i++)); do
    rate="${_pilot_cells[$i]%%:*}"
    config="${_pilot_cells[$i]#*:}"
    for ((k = 0; k < ${extras[$i]}; k++)); do
      _pilot_one extra "$rate" "$config" || return 1
    done
  done
  pilot_status=complete
  return 0
}

# capacity_pilot_cells_json: one JSON line per cell: rate, configuration, repetitions run, valid,
# invalid, and generator_limited (three or more invalid repetitions, pre-registration section 3).
capacity_pilot_cells_json() {
  local i
  for ((i = 0; i < ${#_pilot_cells[@]}; i++)); do
    printf '{"rate":%s,"configuration":"%s","repetitions":%s,"valid":%s,"invalid":%s,"generator_limited":%s}\n' \
      "${_pilot_cells[$i]%%:*}" "${_pilot_cells[$i]#*:}" "${_pilot_runs[$i]}" "${_pilot_valid[$i]}" \
      "${_pilot_invalid[$i]}" "$([[ ${_pilot_invalid[$i]} -ge 3 ]] && echo true || echo false)"
  done
}
