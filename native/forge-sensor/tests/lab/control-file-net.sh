#!/usr/bin/env bash
# W-control of a capacity step (1D-P): opens and closes one file slowly in a transient cgroup of its
# own, outside the allowlist, while the load runs. Started by run-file-net.sh with systemd-run --user
# --scope; it records its cgroup, then becomes af_lab_workload --control-opens, which stops when the
# stop file exists. Nothing of it may appear in the sensor's output.
# usage: control-file-net.sh <pre file> <record file> <af_lab_workload> <its arguments...>
set -eu
[[ $# -ge 4 ]] || { echo "usage: $0 <pre file> <record file> <af_lab_workload> <arguments...>" >&2; exit 2; }
pre="$1" record="$2"
shift 2
read -r cgroup_line </proc/self/cgroup
cgroup_path="/sys/fs/cgroup${cgroup_line#0::}"
printf 'cgroup_path=%s\ncgroup_id=%s\npid=%s\n' "$cgroup_path" "$(stat -c %i -- "$cgroup_path")" "$$" >"$pre"
exec "$@" >"$record"
