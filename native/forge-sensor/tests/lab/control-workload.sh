#!/usr/bin/env bash
# Control workload for the Phase 1B lab run: the same actions as workload-exec-exit.sh, run in the
# caller's cgroup (outside the allowlist) while the sensor is attached. None of its processes may
# appear in the sensor output; the kernel's "filtered" counter accounts for them.
set -u
manifest="" runs="" marker=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --manifest) manifest="$2"; shift 2 ;;
    --runs) runs="$2"; shift 2 ;;
    --marker) marker="$2"; shift 2 ;;
    *) echo "control-workload: unknown option $1" >&2; exit 2 ;;
  esac
done
if [[ -z "$manifest" || -z "$marker" || ! "$runs" =~ ^[1-9][0-9]{0,2}$ ]]; then
  echo "usage: $0 --manifest <file> --runs <1..999> --marker <text>" >&2
  exit 2
fi
read -r cgroup_line </proc/self/cgroup
cgroup_id="$(stat -c %i -- "/sys/fs/cgroup${cgroup_line#0::}")"
export AF_LAB_MARKER="$marker"
printf 'control_pid=%s\ncontrol_cgroup_id=%s\n' "$$" "$cgroup_id" >"$manifest"
for ((i = 0; i < runs; i++)); do
  /bin/true "$marker" &
  child=$!
  wait "$child"
  printf 'control_pid=%s\n' "$child" >>"$manifest"
done
sh -c 'exit 7' &
child=$!
wait "$child"
printf 'control_pid=%s\n' "$child" >>"$manifest"
exit 0
