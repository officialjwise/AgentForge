#!/usr/bin/env bash
# Synthetic workload wrapper for the Phase 1C file and network lab run. Started by
# run-file-net.sh in its own transient cgroup (systemd-run --user --scope); only this cgroup is
# allowlisted.
#
# Before the gate it records its cgroup and blocks reading a FIFO, so the sensor attaches while
# nothing of the workload runs. After "go" it starts af_lab_workload once, which makes a fixed
# sequence of file system calls under the synthetic root and loopback TCP connections and writes
# the manifest that forge_sensor_lab_check compares with the sensor's events.
#
# With --time-opens <n> --timing-out <file> it runs the helper's timing loop instead (n opens of
# one synthetic file) and writes the helper's timing line to <file>. With --rate-opens <r>
# --rate-seconds <s> --timing-out <file> it paces open and close pairs at r per second for s seconds
# (Phase 1D capacity steps, DC-SEN-023) and writes the helper's rate line to <file>.
#
# The markers (an argument, an environment variable, a file name, file content, a TCP payload)
# must never appear in sensor output (privacy check).
set -u

gate="" pre="" helper="" root="" manifest="" burst=0
argv_marker="" env_marker="" name_marker="" content_marker="" payload_marker=""
time_opens=0 timing_out="" rate_opens=0 rate_seconds=0
while [[ $# -gt 0 ]]; do
  [[ $# -ge 2 ]] || { echo "workload-file-net: $1 needs a value" >&2; exit 2; }
  case "$1" in
    --gate) gate="$2" ;;
    --pre) pre="$2" ;;
    --helper) helper="$2" ;;
    --root) root="$2" ;;
    --manifest) manifest="$2" ;;
    --burst) burst="$2" ;;
    --time-opens) time_opens="$2" ;;
    --timing-out) timing_out="$2" ;;
    --rate-opens) rate_opens="$2" ;;
    --rate-seconds) rate_seconds="$2" ;;
    --argv-marker) argv_marker="$2" ;;
    --env-marker) env_marker="$2" ;;
    --name-marker) name_marker="$2" ;;
    --content-marker) content_marker="$2" ;;
    --payload-marker) payload_marker="$2" ;;
    *) echo "workload-file-net: unknown option $1" >&2; exit 2 ;;
  esac
  shift 2
done
if [[ -z "$gate" || -z "$pre" || ! -x "$helper" || ! -d "$root" || -z "$manifest" ||
  -z "$argv_marker" || -z "$env_marker" || -z "$name_marker" || -z "$content_marker" ||
  -z "$payload_marker" || ! "$burst" =~ ^[0-9]{1,6}$ || ! "$time_opens" =~ ^[0-9]{1,6}$ ||
  ! "$rate_opens" =~ ^[0-9]{1,7}$ || ! "$rate_seconds" =~ ^[0-9]{1,2}$ ]] ||
  [[ ( "$time_opens" -gt 0 || "$rate_opens" -gt 0 ) && -z "$timing_out" ]] ||
  [[ "$rate_opens" -gt 0 && "$rate_seconds" -eq 0 ]] ||
  [[ "$rate_opens" -eq 0 && "$rate_seconds" -gt 0 ]]; then
  echo "usage: $0 --gate <fifo> --pre <file> --helper <af_lab_workload> --root <dir>" \
    "--manifest <file> --argv-marker <m> --env-marker <m> --name-marker <m>" \
    "--content-marker <m> --payload-marker <m> [--burst <n>]" \
    "[--time-opens <n> --timing-out <file>]" \
    "[--rate-opens <r> --rate-seconds <s> --timing-out <file>]" >&2
  exit 2
fi

# cgroup v2: /proc/self/cgroup is one line "0::<path>"; the cgroup ID is the directory's inode.
read -r cgroup_line </proc/self/cgroup
cgroup_path="/sys/fs/cgroup${cgroup_line#0::}"
cgroup_id="$(stat -c %i -- "$cgroup_path")"
export AF_LAB_MARKER="$env_marker"
printf 'cgroup_path=%s\ncgroup_id=%s\nworkload_pid=%s\n' "$cgroup_path" "$cgroup_id" "$$" >"$pre.tmp"
mv -- "$pre.tmp" "$pre"

# Blocks until the harness writes a line; "go" once the sensor is attached, anything else aborts.
read -r command <"$gate"
if [[ "$command" != "go" ]]; then
  exit 0
fi

if [[ "$rate_opens" -gt 0 ]]; then
  "$helper" --root "$root" --rate-opens "$rate_opens" --seconds "$rate_seconds" \
    >"$timing_out.tmp" || exit 1
  mv -- "$timing_out.tmp" "$timing_out"
  exit 0
fi

if [[ "$time_opens" -gt 0 ]]; then
  "$helper" --root "$root" --time-opens "$time_opens" >"$timing_out.tmp" || exit 1
  mv -- "$timing_out.tmp" "$timing_out"
  exit 0
fi

"$helper" --root "$root" --manifest "$manifest" --burst "$burst" \
  --name-marker "$name_marker" --content-marker "$content_marker" \
  --payload-marker "$payload_marker" --argv-marker "$argv_marker"
exit $?
