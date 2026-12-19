#!/usr/bin/env bash
# shellcheck disable=SC2016 # the jq programs are single-quoted on purpose
# Self-test of file-net-delivery-check.sh, the independent check of Phase 1D live run 6. Written on
# 2026-12-18, before run 6. Needs bash and jq only, no binary of the project and no privilege.
#
# No delivered file and network run exists before run 6, so the self-test builds a synthetic one
# from two preserved runs: the Phase 1C file-net run at d85dfbe (its events, both manifests, the
# capability report, the policy, the raw capture) and live run 1 at a5898c1 (the delivery
# documents: lifecycle records, the export report, r1's summary, the delivery account, health 1.3).
# The events are renumbered around the lifecycle records (sensor_start 1, config_loaded 2, a
# heartbeat at 23, sensor_stop at 40) and given the Phase 1D minors and the workload attribution of
# run 1 with the ID lab-file-net. The result is a fixture, not evidence: it shows the checker passes
# a run of the expected shape and fails each listed defect, not how run 6 will turn out.
#
# Usage: bash file-net-delivery-check.selftest.sh [<phase-1c-file-net-run> <live-run-1>]
# Defaults: the preserved runs in this repository. Writes only in a temporary directory, removed at
# exit. Exit codes: 0 every case behaved as expected; 1 otherwise.
set -u -o pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../../../.." && pwd)"
p1c="${1:-$repo/docs/evidence/phase-1c/lab-runs/20261208T100202Z-file-net}"
r1run="${2:-$here/20261217T194259Z-smoke-delivery}"
checker="$here/file-net-delivery-check.sh"
for dir in "$p1c" "$r1run"; do
  [[ -d "$dir" ]] || { echo "selftest: no directory $dir" >&2; exit 1; }
done

work="$(mktemp -d "${TMPDIR:-/tmp}/file-net-check-selftest.XXXXXX")" || exit 1
trap 'rm -rf -- "$work"' EXIT

edit() { # edit FILE FILTER [jq options]: one JSON document
  local file=$1 filter=$2
  shift 2
  jq "$@" "$filter" "$file" >"$file.new" && mv -- "$file.new" "$file"
}
edit_lines() { # edit_lines FILE FILTER [jq options]: NDJSON, one line per document
  local file=$1 filter=$2
  shift 2
  jq -c "$@" "$filter" "$file" >"$file.new" && mv -- "$file.new" "$file"
}

# ---- The synthetic delivered run. ----
base="$work/base"
mkdir -p -- "$base/delivery"
for file in workload.manifest.json control.manifest.json capability-report.json \
  redaction-policy.json raw-capture.ndjson loader.log workload.pre workload.out control.out; do
  cp -- "$p1c/$file" "$base/$file"
done
for file in collector.json enrollment.json r1.out r1.err r1.port; do
  cp -- "$r1run/delivery/$file" "$base/delivery/$file"
done
boot="$(jq -r '.boot_id' "$p1c/summary.json")"
workload="$(jq -c '.workload | .id = "lab-file-net"' "$r1run/events.ndjson" | head -n 1)"
coverage="$(jq -c '.coverage' "$p1c/capability-report.json")"
jq -c --argjson w "$workload" '
  (.sequence | tonumber) as $s
  | .sequence = ((if $s <= 20 then $s + 2 else $s + 3 end) | tostring)
  | .schema_version = (if .schema == "agentforge.sensor.process_event" then "1.2" else "1.1" end)
  | .workload = $w | .config_version = "lab-delivery-file-net"' \
  "$p1c/events.ndjson" >"$base/events.ndjson"
jq -c --arg boot "$boot" --argjson hooks "$(jq -c '.hooks' "$p1c/summary.json")" '
  .boot_id = $boot | .config_version = "lab-delivery-file-net"
  | if .lifecycle_type == "sensor_start" then .hooks = $hooks | .sequence = "1"
    elif .lifecycle_type == "config_loaded" then .sequence = "2"
    elif .lifecycle_type == "heartbeat" then .sequence = "23"
    else .sequence = "40" end' "$r1run/lifecycle.ndjson" >"$base/lifecycle.ndjson"
jq --slurpfile r "$r1run/summary.json" --arg boot "$boot" --argjson cov "$coverage" '
  .delivery = ($r[0].delivery | .stream.boot_id = $boot | .stream.last_sequence = 40)
  | .last_sequence = "40" | .pipeline.sequenced = "40" | .pipeline.sink_accepted = "40"
  | .coverage = $cov' "$p1c/summary.json" >"$base/summary.json"
jq --arg boot "$boot" '
  .records = {"events": 36, "lifecycle": 4,
               "by_schema": {"agentforge.sensor.lifecycle_event": 4,
                             "agentforge.sensor.process_event": 3,
                             "agentforge.sensor.file_event": 25,
                             "agentforge.sensor.network_event": 8}}
  | .streams[0].boot_id = $boot | .streams[0].events = 36 | .streams[0].lifecycle = 4
  | .streams[0].last_sequence = "40"
  | .stream_state.streams[0].boot_id = $boot
  | .stream_state.streams[0].highest_contiguous_sequence = "40"' \
  "$r1run/export-report.json" >"$base/export-report.json"
cp -- "$base/export-report.json" "$base/delivery/export-report.json"
jq --arg boot "$boot" '.stream_state.streams[0].boot_id = $boot
  | .stream_state.streams[0].highest_contiguous_sequence = "40"' \
  "$r1run/delivery/r1-summary.json" >"$base/delivery/r1-summary.json"
jq -c --arg boot "$boot" --argjson cov "$coverage" '.boot_id = $boot | .coverage = $cov' \
  "$r1run/health.ndjson" >"$base/health.ndjson"
cat >"$base/run-summary.txt" <<'EOF'
mode=file-net
delivery=1
result=PASS
commit=a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd
uncommitted_paths=0
loader_exit=0 expected=0
checker_exit=0
delivery_checks_exit=0
markers_planted_by_workload=1
detach before: af_programs=0 af_maps=0 links=1
detach after:  af_programs=0 af_maps=0 links=1
detach_ok=1
EOF

passed=0
failures=0
report() { # report OK NAME DETAIL
  if [[ "$1" -eq 0 ]]; then
    passed=$((passed + 1))
    echo "ok     $2"
  else
    failures=$((failures + 1))
    echo "NOT OK $2: $3"
  fi
}

# The fixture of the expected shape passes, with no FAIL line.
out="$(bash "$checker" "$base")"
status=$?
fails="$(grep -c '^FAIL' <<<"$out")"
passes="$(grep -c '^PASS' <<<"$out")"
if [[ $status -eq 0 && "$(tail -n 1 <<<"$out")" == "VERDICT PASS" && "$fails" -eq 0 ]]; then
  report 0 "the synthetic run of the expected shape passes ($passes PASS lines)" ""
else
  report 1 "the synthetic run of the expected shape passes" "exit $status, $fails FAIL lines"
  printf '%s\n' "$out" | grep '^FAIL' >&2
fi

# Each case copies the fixture, applies one defect and expects exit 1, VERDICT FAIL and a FAIL
# line that contains the expected text.
expect_fail() { # expect_fail NAME EXPECTED_TEXT MUTATION_FUNCTION
  local dir="$work/case-$1" out status
  cp -R -- "$base" "$dir"
  if ! "$3" "$dir"; then
    report 1 "$1" "the mutation itself failed"
    return
  fi
  out="$(bash "$checker" "$dir")"
  status=$?
  if [[ $status -eq 1 && "$(tail -n 1 <<<"$out")" == "VERDICT FAIL" ]] &&
    grep -qF -- "$2" <<<"$(grep '^FAIL' <<<"$out")"; then
    report 0 "$1" ""
  else
    report 1 "$1" "exit $status; expected a FAIL line with: $2"
  fi
  rm -rf -- "$dir"
}

seq_of() { # seq_of DIR STEP: the sequence of the event the fixture gives a manifest step
  jq -r --arg step "$2" --slurpfile m "$1/workload.manifest.json" '
    ($m[0].file_ops | map(select(.step == $step)) | .[0]) as $s
    | select(.schema == "agentforge.sensor.file_event" and .path == $s.path
             and .operation == $s.operation and .tid == $s.tid) | .sequence' \
    "$1/events.ndjson" | head -n 1
}

m_confidence() { edit_lines "$1/events.ndjson" 'if .sequence == "10" then .workload.confidence = "medium" else . end'; }
m_net_workload() { edit_lines "$1/events.ndjson" 'if .operation == "tcp_close" then .workload.id = "other" else . end'; }
m_missing_step() {
  local seq
  seq="$(seq_of "$1" openat2)"
  [[ -n "$seq" ]] && edit_lines "$1/events.ndjson" 'select(.sequence != $q)' --arg q "$seq"
}
m_clear_path() { edit_lines "$1/events.ndjson" 'if .sequence == "4" then .path = "/etc/ld.so.cache" | .path_redaction = "verbatim" else . end'; }
m_secret_path() {
  edit_lines "$1/events.ndjson" \
    'if .sequence == "5" then .path = ($root + "/secret/s-x.txt") | .path_redaction = "verbatim" else . end' \
    --arg root "$(jq -r '.root' "$1/workload.manifest.json")"
}
m_control_dir() {
  edit_lines "$1/events.ndjson" \
    'if .sequence == "6" then .path = ($root + "/a.txt") | .path_redaction = "verbatim" else . end' \
    --arg root "$(jq -r '.root' "$1/control.manifest.json")"
}
m_marker_text() { printf 'af-lab-payload-0011223344556677\n' >>"$1/delivery/r1.err"; }
m_marker_hex() {
  printf '{"hex":"00%s00"}\n' "$(printf 'af-lab-content-' | od -An -tx1 | tr -d ' \n')" >>"$1/raw-capture.ndjson"
}
m_marker_name() { printf 'af-lab-name-0011223344556677\n' >>"$1/loader.log"; }
m_stop_loss() { edit_lines "$1/lifecycle.ndjson" 'if .lifecycle_type == "sensor_stop" then .loss.spool = "1" else . end'; }
m_beat_loss() { edit_lines "$1/lifecycle.ndjson" 'if .lifecycle_type == "heartbeat" then .loss.kernel = "3" else . end'; }
m_uptime() { edit_lines "$1/lifecycle.ndjson" 'if .lifecycle_type == "heartbeat" then .uptime_ns = "99999999999" else . end'; }
m_export_marker() {
  edit "$1/export-report.json" '.loss_markers.count = 1 | .loss_markers.sequences = 1
    | .loss_markers.listed = [{"from_sequence": "7", "to_sequence": "7", "stage": "spool"}]'
}
m_export_new() { edit "$1/export-report.json" '.batches.new = 4'; }
m_r1_error() { edit "$1/delivery/r1-summary.json" '.errors_sent.internal_error = 1'; }
m_r1_duplicate() { edit "$1/delivery/r1-summary.json" '.batches.duplicate = 1'; }
m_r1_holes() { edit "$1/delivery/r1-summary.json" '.stream_state.streams[0].ranges = [["41", "42"]]'; }
m_cookie() { edit_lines "$1/events.ndjson" 'if .operation == "tcp_established" and .family == "ipv4" then .socket_cookie = "999999" else . end'; }
m_close_attribution() { edit_lines "$1/events.ndjson" 'if .operation == "tcp_close" and .family == "ipv6" then .attribution = "process_context" else . end'; }
m_refused_established() {
  local port
  port="$(jq -r '.tcp[] | select(.step == "ipv4_refused") | .dst_port' "$1/workload.manifest.json")"
  edit_lines "$1/events.ndjson" \
    'if .dst_port == $p and .operation == "tcp_close" then .operation = "tcp_established" | .new_state = "established" else . end' \
    --argjson p "$port"
}
m_extra_net() { edit_lines "$1/events.ndjson" 'if .operation == "tcp_close" and .family == "ipv6" then .dst_port = 2 else . end'; }
m_pki_left() { mkdir -p "$1/delivery/pki" && : >"$1/delivery/pki/collector-lab-forge-sensor.key"; }
m_key_file() { : >"$1/delivery/stray.pem"; }
m_spool_left() { mkdir -p "$1/delivery/spool"; }
m_health_missing() { rm -f -- "$1/health.ndjson"; }
m_events_malformed() { printf '{"schema":' >>"$1/events.ndjson"; }
m_control_event() {
  edit_lines "$1/events.ndjson" 'if .sequence == "7" then .process.pid = $pid else . end' \
    --argjson pid "$(jq '.pid' "$1/control.manifest.json")"
}
m_no_heartbeat() { edit_lines "$1/lifecycle.ndjson" 'select(.lifecycle_type != "heartbeat")'; }
m_health_spool_full() { edit_lines "$1/health.ndjson" 'if .state == "stopping" then .extended_degraded_reasons += ["spool_full"] else . end'; }
m_transport_again() { edit_lines "$1/health.ndjson" 'if .state == "stopped" then .extended_degraded_reasons = ["transport_not_started"] else . end'; }
m_health_loss() { edit_lines "$1/health.ndjson" 'if .state == "running" then .loss.kernel = "2" else . end'; }
m_detach() { sed 's/^detach after:  af_programs=0 af_maps=0 links=1$/detach after:  af_programs=0 af_maps=0 links=2/' "$1/run-summary.txt" >"$1/rs" && mv -- "$1/rs" "$1/run-summary.txt"; }
m_commit() { sed 's/^commit=.*/commit=f26a4720000000000000000000000000000000000/' "$1/run-summary.txt" >"$1/rs" && mv -- "$1/rs" "$1/run-summary.txt"; }
m_loader_exit() { sed 's/^loader_exit=.*/loader_exit=1 expected=0/' "$1/run-summary.txt" >"$1/rs" && mv -- "$1/rs" "$1/run-summary.txt"; }
m_queue_dropped() { edit "$1/summary.json" '.pipeline.queue_dropped = "1"'; }
m_rb_reserve() { edit "$1/summary.json" '.kernel_groups.file.rb_reserve_failed = "4"'; }
m_policy_count() { edit "$1/summary.json" '.pipeline.dropped_by_policy = "0"'; }
m_read_errors() { edit "$1/summary.json" '.kernel_groups.file.read_errors = "0"'; }
m_start_hook() { edit_lines "$1/lifecycle.ndjson" 'if .lifecycle_type == "sensor_start" then .hooks[0].status = "failed" else . end'; }
m_coverage() { edit "$1/summary.json" '.coverage.file_open_mode = "write_intent_only"'; }
m_extra_exec() {
  edit_lines "$1/events.ndjson" \
    'if .event_type == "process_exit" and .process.pid == $ppid then .event_type = "process_exec" else . end' \
    --argjson ppid "$(jq '.ppid' "$1/workload.manifest.json")"
}
m_exit_status() {
  edit_lines "$1/events.ndjson" \
    'if .event_type == "process_exit" and .process.pid == $pid then .exit_code = 256 else . end' \
    --argjson pid "$(jq '.pid' "$1/workload.manifest.json")"
}
m_reconnect() { edit "$1/summary.json" '.delivery.sender.reconnects = 1'; }
m_not_drained() { edit "$1/summary.json" '.delivery.drained = false'; }
m_schema_minor() { edit_lines "$1/events.ndjson" 'if .sequence == "9" then .schema_version = "1.0" else . end'; }
m_duplicate_seq() { edit_lines "$1/events.ndjson" 'if .sequence == "9" then .sequence = "8" else . end'; }
m_source_kind() { edit_lines "$1/lifecycle.ndjson" 'if .lifecycle_type == "heartbeat" then .source_kind = "mock" else . end'; }
m_hook_optional() { edit "$1/summary.json" '.hooks[2].detail = "optional"'; }
m_sys_admin() { edit "$1/capability-report.json" '.capabilities.bounding_has_sys_admin = true'; }
m_missing_member() { edit "$1/summary.json" 'del(.kernel_groups)'; }
m_extra_lifecycle() { edit_lines "$1/lifecycle.ndjson" 'if .lifecycle_type == "heartbeat" then .lifecycle_type = "loss_marker" else . end'; }

expect_fail attribution-confidence "every event: the workload's cgroup" m_confidence
expect_fail attribution-network-workload "every event: the workload's cgroup" m_net_workload
expect_fail missing-file-step "missing: openat2" m_missing_step
expect_fail path-in-clear "no path in clear or by prefix" m_clear_path
expect_fail path-under-secret "no event path under the dropped directory" m_secret_path
expect_fail control-directory-named "names the control workload's directory" m_control_dir
expect_fail marker-as-text "privacy: none of the five marker prefixes" m_marker_text
expect_fail marker-as-hexadecimal "privacy: none of the five marker prefixes" m_marker_hex
expect_fail name-marker-in-loader-log "privacy: none of the five marker prefixes" m_marker_name
expect_fail stop-reports-loss "heartbeats and sensor_stop: zero loss" m_stop_loss
expect_fail heartbeat-reports-loss "heartbeats and sensor_stop: zero loss" m_beat_loss
expect_fail uptime-goes-back "heartbeats and sensor_stop: zero loss at all five stages; uptimes increase" m_uptime
expect_fail export-loss-marker "export: no loss marker" m_export_marker
expect_fail export-extra-batch "export: one stream" m_export_new
expect_fail r1-sent-an-error "r1: the session ended by the collector's ERROR" m_r1_error
expect_fail r1-duplicate "r1: no crash point" m_r1_duplicate
expect_fail r1-stream-holes "r1's stream state" m_r1_holes
expect_fail socket-cookie-split "TCP step ipv4_exchange" m_cookie
expect_fail close-attribution "TCP step ipv6_exchange" m_close_attribution
expect_fail refused-reported-established "TCP step ipv4_refused" m_refused_established
expect_fail network-event-outside-manifest "network: the manifest has TCP steps" m_extra_net
expect_fail pki-left-behind "the development PKI, the spool and the receiver's log are gone" m_pki_left
expect_fail key-file-left "no key file remains" m_key_file
expect_fail spool-left-behind "the development PKI, the spool and the receiver's log are gone" m_spool_left
expect_fail health-missing "inputs: the 11 files exist and are not empty" m_health_missing
expect_fail events-malformed "the jq checker ran to completion" m_events_malformed
expect_fail control-workload-event "control workload: completed in another cgroup" m_control_event
expect_fail no-heartbeat "lifecycle: sensor_start at 1" m_no_heartbeat
expect_fail lifecycle-loss-marker "lifecycle: sensor_start at 1" m_extra_lifecycle
expect_fail health-spool-full "health: every line contract 1.3" m_health_spool_full
expect_fail health-transport-returns "health: transport_not_started only before" m_transport_again
expect_fail health-kernel-loss "health: every line contract 1.3" m_health_loss
expect_fail detach-link-left "detach, from the harness's bpftool counts" m_detach
expect_fail other-commit "harness record (carried)" m_commit
expect_fail loader-exit "harness record (carried)" m_loader_exit
expect_fail queue-dropped "loader: zero loss" m_queue_dropped
expect_fail ring-buffer-loss "loader: zero loss" m_rb_reserve
expect_fail policy-drop-uncounted "policy: dropped_by_policy equals" m_policy_count
expect_fail read-error-uncounted "the unreadable path is counted" m_read_errors
expect_fail start-hook-failed "sensor_start: the five expected hooks" m_start_hook
expect_fail coverage-differs "coverage: the same in the capability report" m_coverage
expect_fail second-exec "the workload's exec: exactly one exec" m_extra_exec
expect_fail workload-exit-status "the workload's exit: one exit with status 0" m_exit_status
expect_fail sender-reconnected "sender: one connect attempt" m_reconnect
expect_fail not-drained "the loader drained its spool" m_not_drained
expect_fail phase-1c-minor "every event in a Phase 1D contract" m_schema_minor
expect_fail duplicate-sequence "every sequence 1..n is exactly one" m_duplicate_seq
expect_fail mock-lifecycle-record "every event and lifecycle record is a live_kernel record" m_source_kind
expect_fail hook-optional "loader: the five expected hooks attached, each required" m_hook_optional
expect_fail cap-sys-admin "capability report 1.1" m_sys_admin
expect_fail missing-member-fails-closed "(an input is missing or malformed)" m_missing_member

# A checker that prints nothing, and one that cannot be compiled, must fail the verdict.
silent="$work/silent.jq"
printf 'empty\n' >"$silent"
out="$(FILE_NET_DELIVERY_CHECK_JQ="$silent" bash "$checker" "$base")"
status=$?
if [[ $status -eq 1 && "$(tail -n 1 <<<"$out")" == "VERDICT FAIL" ]] &&
  grep -qF "FAIL the jq checker printed at least one PASS line" <<<"$out"; then
  report 0 "silent-checker" ""
else
  report 1 "silent-checker" "exit $status"
fi
broken="$work/broken.jq"
printf 'line("x";\n' >"$broken"
out="$(FILE_NET_DELIVERY_CHECK_JQ="$broken" bash "$checker" "$base" 2>/dev/null)"
status=$?
if [[ $status -eq 1 && "$(tail -n 1 <<<"$out")" == "VERDICT FAIL" ]] &&
  grep -qF "FAIL the jq checker ran to completion" <<<"$out"; then
  report 0 "checker-does-not-compile" ""
else
  report 1 "checker-does-not-compile" "exit $status"
fi

echo "file-net-delivery-check self-test: $passed passed, $failures failed (jq $(jq --version | sed 's/^jq-//'), bash $BASH_VERSION)"
[[ $failures -eq 0 ]]
