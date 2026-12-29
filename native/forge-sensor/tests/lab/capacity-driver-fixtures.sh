#!/usr/bin/env bash
# Stand-ins for tests that run the real pilot driver without a lab (capacity-driver.test.sh and
# pilot-start.test.py): a directory with the driver's real files and a stand-in step that returns real
# records, a build with files for programs, and uname, df and git.
# Usage: capacity-driver-fixtures.sh <directory>: makes lab/, bin/, fixtures/ and build/ in it.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
work="$1"
# The driver's directory, with the real files and the stand-in step.
lab="$work/lab"
mkdir -p "$lab" "$work/bin" "$work/fixtures"
cp "$here"/run-pilot.sh "$here"/pilot-records.py "$here"/capacity-*.sh "$here"/capacity-*.jq "$lab/"
evidence="$here/../../../../docs/evidence"
pf="$evidence/phase-1d-p/lab-runs/20261225T143720Z-file-net-capacity-delivery"
jq -c -s --argjson interval_ms 1000 -f "$here/capacity-health.jq" "$pf/health.ndjson" >"$work/pf-health.json"
# Real records: the loss-free I2 run of 25 December with the health figures of its health stream, and
# a loss-free I1 step of the 60fb75a sweep with the generator's counts of the I2 run.
jq -c --slurpfile hf "$work/pf-health.json" '.schema_version = "1.5" | .health_figures = $hf[0]' \
  "$pf/capacity-step.json" >"$work/fixtures/I2.json"
jq -c --slurpfile i2 "$work/fixtures/I2.json" '. + ($i2[0] | {requested_seconds, burst_opens,
  offered_opens, workload_target_opens, workload_elapsed_ns}) | .configuration = "I1"' \
  "$evidence/phase-1d/lab-runs/capacity-corrected-60fb75a/20261208T163316Z-file-net-capacity/capacity-step.json" \
  >"$work/fixtures/I1.json"
# What a step of schema 1.6 says of its own measures; capacity-step.test.sh tests where that comes from.
for configuration in I1 I2; do
  jq -c '.schema_version = "1.6" | .control = {complete: true} | .measure_faults = [] |
    if .configuration == "I2" then .delivery.latency = {complete: true} else . end' \
    "$work/fixtures/$configuration.json" >"$work/fixtures/$configuration.tmp"
  mv -- "$work/fixtures/$configuration.tmp" "$work/fixtures/$configuration.json"
done
cat >"$lab/run-file-net.sh" <<'STEP'
#!/usr/bin/env bash
# Stand-in for run-file-net.sh. The file rules in SHIM_WORK has lines "<call number> <rule>": fail, pacing,
# class, nocounts, hang (never ends by itself), replace (a program changes), nosampler (the host
# sampler is killed), broken (no JSON), and
# rate, seconds, ring or config (the record is of another repetition), control, latency or measures
# (incomplete) and old (a record without these members). SHIM_RUNS is where the run directories go.
# SHIM_STEP_S is how long a step takes. With SHIM_PASSWORD the first call asks for a password as sudo does.
[[ -t 0 ]] || { echo "run-file-net: refusing: needs an interactive terminal for sudo (use ssh -t)" >&2; exit 2; }
configuration=I1
rate=0
seconds=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --rate) rate="$2"; shift 2 ;;
    --seconds) seconds="$2"; shift 2 ;;
    --ring-bytes) ring="$2"; shift 2 ;;
    --build-dir) build="$2"; shift 2 ;;
    --delivery) configuration=I2; shift ;;
    *) shift 2 ;;
  esac
done
n=$(($(cat "$SHIM_WORK/count" 2>/dev/null || echo 0) + 1))
echo "$n" >"$SHIM_WORK/count"
echo "$rate $configuration" >>"$SHIM_WORK/calls"
if [[ -n "${SHIM_PASSWORD:-}" && "$n" -eq 1 ]]; then
  stty -echo
  printf '[sudo] password for tester: '
  read -r answer
  stty echo
  echo
  [[ "$answer" == "$SHIM_PASSWORD" ]] || { echo "run-file-net: wrong password"; exit 1; }
fi
run_dir="${SHIM_RUNS:-$SHIM_WORK/runs}/$n"
mkdir -p "$run_dir"
for name in summary.json events.ndjson health.ndjson lifecycle.ndjson latency.ndjson; do
  echo "stand-in" >"$run_dir/$name"
done
now() { python3 -c 'import datetime; print(datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S.%f000Z"))' 2>/dev/null; }
from="$(now)"
[[ -z "${SHIM_STEP_S:-}" ]] || sleep "$SHIM_STEP_S"
echo "[harness] run directory: $run_dir"
rule="$(awk -v n="$n" '$1 == n {print $2}' "$SHIM_WORK/rules")"
[[ "$rule" != fail ]] || exit 1
case "$rule" in
  pacing) change='.offered_opens -= 100' ;;
  class) change='.sensor_counters.reconciliation.pipeline = false' ;;
  nocounts) change='del(.workload_elapsed_ns)' ;;
  hang) echo "[harness] hanging in $n"; sleep 60; exit 1 ;;
  replace) echo "another program" >"$build/native/forge-sensor/linux/af_lab_workload"; change=. ;;
  nosampler) pkill -KILL -f "pilot-records.py sample --out-dir $HOME/"; change=. ;;
  broken) echo '{"schema": ' >"$run_dir/capacity-step.json"; exit 0 ;;
  rate) change='.requested_rate_per_second = 777' ;;
  seconds) change='.requested_seconds += 1' ;;
  control) change='.control.complete = false' ;;
  latency) change='.delivery.latency.complete = false' ;;
  measures) change='.measure_faults = ["window: missing drain_end"]' ;;
  old) change='del(.control, .measure_faults, .delivery.latency)' ;;
  ring) change='.ring_bytes = 262144' ;;
  config) change='.configuration = (if .configuration == "I1" then "I2" else "I1" end)' ;;
  *) change=. ;;
esac
jq -c --arg from "$from" --arg to "$(now)" --argjson rate "$rate" --argjson seconds "$seconds" --argjson ring "$ring" \
  "(.requested_rate_per_second = \$rate | .requested_seconds = \$seconds | .ring_bytes = \$ring | .workload_target_opens = \$rate * 10
  | .offered_opens = \$rate * 10 | .window = {cpu_start: {utc: \$from}, drain_end: {utc: \$to}, cpu_end: {utc: \$to}}) | $change" "$SHIM_WORK/fixtures/$configuration.json" >"$run_dir/capacity-step.json"
echo "[harness] done $n"
STEP
cat >"$work/bin/uname" <<'STUB'
#!/bin/sh
[ "$1" = -s ] && { echo Linux; exit 0; }
[ "$1" = -m ] && { echo aarch64; exit 0; }
echo test-kernel
STUB
cat >"$work/bin/df" <<'STUB'
#!/bin/sh
n=$(($(cat "$SHIM_WORK/disk-calls" 2>/dev/null || echo 0) + 1))
echo "$n" >"$SHIM_WORK/disk-calls"
echo Avail
[ "$n" = "${SHIM_DISK_LOW:-0}" ] && { echo 1000; exit 0; }
echo 12884901888
STUB
cat >"$work/bin/git" <<'STUB'
#!/bin/sh
case "$*" in
  *rev-parse*) echo 0123456789abcdef0123456789abcdef01234567 ;;
  *status*) [ -z "${SHIM_DIRTY:-}" ] || echo "?? file" ;;
esac
STUB
if ! command -v sha256sum >/dev/null; then
  printf '#!/bin/sh\nshift\nexec shasum -a 256 -- "$@"\n' >"$work/bin/sha256sum"
fi
chmod +x "$work/bin/"*
build="$work/build"
mkdir -p "$build/native/forge-sensor/linux" "$build/native/forge-sensor/receiver" "$build/native/forge-sensor/tls"
for file in linux/forge_sensor_smoke linux/af_lab_workload forge_sensor_lab_check \
  receiver/forge-sensor-test-receiver receiver/forge-sensor-receiver-export tls/forge-dev-pki; do
  echo "$file" >"$build/native/forge-sensor/$file"
done
