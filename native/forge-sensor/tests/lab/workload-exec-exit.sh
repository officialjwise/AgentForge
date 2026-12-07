#!/usr/bin/env bash
# Synthetic workload for the Phase 1B exec/exit lab run. Started by run-exec-exit-smoke.sh in its
# own transient cgroup (systemd-run --user --scope); only this cgroup is allowlisted.
#
# Before the gate it records its cgroup and blocks reading a FIFO, so its own exec happened before
# the sensor attached and only its exit is expected. After "go" it runs a known sequence and writes
# the manifest that forge_sensor_lab_check compares against the events:
#   N x /bin/true <marker>              -> N exec + N exit, status 0, parent = this shell
#   sh -c 'exit 7'                      -> exec + exit, status 7
#   sh -c '/bin/true <marker>; exit 3'  -> exec + exit (status 3) and a grandchild exec + exit
#   this shell exits 0                  -> exit
# Expected events: 2N + 7. After the gate it uses only builtins and the commands above: command
# substitution, pipelines or subshells would fork extra processes whose exits are observed.
# The marker (argv and environment) must never appear in sensor output (privacy check).
set -u

gate="" pre="" manifest="" runs="" marker=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --gate) gate="$2"; shift 2 ;;
    --pre) pre="$2"; shift 2 ;;
    --manifest) manifest="$2"; shift 2 ;;
    --runs) runs="$2"; shift 2 ;;
    --marker) marker="$2"; shift 2 ;;
    *) echo "workload-exec-exit: unknown option $1" >&2; exit 2 ;;
  esac
done
if [[ -z "$gate" || -z "$pre" || -z "$manifest" || -z "$marker" || ! "$runs" =~ ^[1-9][0-9]{0,2}$ ]]; then
  echo "usage: $0 --gate <fifo> --pre <file> --manifest <file> --runs <1..999> --marker <text>" >&2
  exit 2
fi

# cgroup v2: /proc/self/cgroup is one line "0::<path>"; the cgroup ID is the directory's inode.
read -r cgroup_line </proc/self/cgroup
cgroup_path="/sys/fs/cgroup${cgroup_line#0::}"
cgroup_id="$(stat -c %i -- "$cgroup_path")"
export AF_LAB_MARKER="$marker"
printf 'cgroup_path=%s\ncgroup_id=%s\nworkload_pid=%s\n' "$cgroup_path" "$cgroup_id" "$$" >"$pre.tmp"
mv -- "$pre.tmp" "$pre"

# Blocks until the harness writes a line; "go" once the sensor is attached, anything else aborts.
read -r command <"$gate"
if [[ "$command" != "go" ]]; then
  exit 0
fi

# ---- From here on: builtins and the expected children only. ----
printf 'workload_pid=%s\nuid=%s\nworkload_cgroup_id=%s\n' "$$" "$UID" "$cgroup_id" >"$manifest"
for ((i = 0; i < runs; i++)); do
  /bin/true "$marker" &
  child=$!
  wait "$child"
  printf 'true_pid=%s\n' "$child" >>"$manifest"
done
sh -c 'exit 7' &
child=$!
wait "$child"
printf 'exit_child_pid=%s\n' "$child" >>"$manifest"
sh -c '/bin/true "$1"; exit 3' sh "$marker" &
child=$!
wait "$child"
printf 'nested_pid=%s\ndone=1\n' "$child" >>"$manifest"
exit 0
