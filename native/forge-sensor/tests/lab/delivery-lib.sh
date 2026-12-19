# shellcheck shell=bash
# Phase 1D delivery steps of the lab harness: a development PKI, the test receiver, a collector
# configuration 1.3, the export of what the receiver stored, the reconciliation of the collector's
# and the receiver's accounts, and the cleanup. Sourced by run-exec-exit-smoke.sh and
# run-file-net.sh (--delivery) and by delivery-lib.test.sh, which runs every step here with the
# mock collector on any machine. Nothing here is privileged: the calling script elevates the
# loader, and only the loader. Written for bash 3.2 as well (no associative arrays or namerefs).
#
# One private directory per run holds everything (delivery_init): pki/ (private keys included),
# enrollment.json, receiver/ (the receiver's batch log and stream state), spool/ (the collector's
# encrypted spool), collector.json, each receiver instance's output and summary, receiver.pid and
# export-report.json. delivery_cleanup removes the keys and the stores once the export exists.
# Everything written is synthetic: the PKI is a development PKI and the records come from the
# synthetic workload (or a synthetic fixture).

delivery_lib_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

# delivery_init DIR COLLECTOR_ID PKI_BIN RECEIVER_BIN EXPORT_BIN: creates DIR (0700, must not
# exist) with a development PKI for the collector and the receiver's enrollment file.
delivery_init() {
  delivery_dir=$1
  delivery_collector=$2
  delivery_pki_bin=$3
  delivery_receiver_bin=$4
  delivery_export_bin=$5
  mkdir -m 0700 -- "$delivery_dir" || return 1
  "$delivery_pki_bin" --out "$delivery_dir/pki" --collector "$delivery_collector" --no-negative \
    >/dev/null || return 1
  printf '{"format":"agentforge.sensor.receiver_enrollment","version":1,"collectors":["%s"]}\n' \
    "$delivery_collector" >"$delivery_dir/enrollment.json"
}

# delivery_start_receiver NAME LISTEN [RECEIVER_OPTION...]: starts the test receiver in the
# background on LISTEN (127.0.0.1:0 for a free port, or 127.0.0.1:PORT to take a port again after a
# stop) with DIR/receiver as its state directory, and waits for it to listen. Further options go to
# the receiver (its test hooks, such as --crash-after-stored). Sets delivery_receiver_port and
# delivery_receiver_pid and records the PID in DIR/receiver.pid (so that a subshell can start it
# and the caller stop it). The instance's output goes to DIR/NAME.out and DIR/NAME.err, its
# summary at a clean stop to DIR/NAME-summary.json.
delivery_start_receiver() {
  local name=$1 listen=$2 pid waited=0
  shift 2
  if ! mkdir -p "$delivery_dir/receiver" || ! chmod 0700 "$delivery_dir/receiver"; then
    return 1
  fi
  rm -f -- "$delivery_dir/$name.port" "$delivery_dir/$name-summary.json"
  "$delivery_receiver_bin" --ca "$delivery_dir/pki/ca.crt" --cert "$delivery_dir/pki/receiver.crt" \
    --key "$delivery_dir/pki/receiver.key" --enrollment "$delivery_dir/enrollment.json" \
    --state-dir "$delivery_dir/receiver" --listen "$listen" --port-file "$delivery_dir/$name.port" \
    --summary "$delivery_dir/$name-summary.json" "$@" \
    </dev/null >"$delivery_dir/$name.out" 2>"$delivery_dir/$name.err" &
  pid=$!
  # shellcheck disable=SC2034 # read by the scripts that source this library
  delivery_receiver_pid=$pid
  printf '%s %s\n' "$pid" "$name" >"$delivery_dir/receiver.pid"
  while [[ ! -s "$delivery_dir/$name.port" ]]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      rm -f -- "$delivery_dir/receiver.pid"
      echo "delivery: the receiver $name exited before listening: $(cat -- "$delivery_dir/$name.err")" >&2
      return 1
    fi
    sleep 0.1
    waited=$((waited + 1))
    if [[ $waited -gt 300 ]]; then
      delivery_stop_receiver >/dev/null 2>&1 || true
      echo "delivery: the receiver $name did not listen within 30 s" >&2
      return 1
    fi
  done
  # shellcheck disable=SC2034 # read by the scripts that source this library
  delivery_receiver_port=$(<"$delivery_dir/$name.port")
}

# delivery_forget_receiver: the running instance ended on its own (a crash test hook); forgets its
# PID so that delivery_stop_receiver does not signal a PID that may have been reused.
delivery_forget_receiver() {
  rm -f -- "$delivery_dir/receiver.pid"
}

# delivery_stop_receiver: stops the running receiver instance (SIGTERM) and waits up to 30 s for
# it to end (then SIGKILL). Returns 0 when it ended and wrote its summary (a clean stop), 1
# otherwise; 0 when none runs.
delivery_stop_receiver() {
  local pid name waited=0
  [[ -s "$delivery_dir/receiver.pid" ]] || return 0
  read -r pid name <"$delivery_dir/receiver.pid"
  rm -f -- "$delivery_dir/receiver.pid"
  kill -TERM "$pid" 2>/dev/null || true
  while kill -0 "$pid" 2>/dev/null; do
    sleep 0.1
    waited=$((waited + 1))
    if [[ $waited -gt 300 ]]; then
      kill -KILL "$pid" 2>/dev/null || true
      echo "delivery: the receiver $name did not stop within 30 s; killed" >&2
      wait "$pid" 2>/dev/null || true
      return 1
    fi
  done
  wait "$pid" 2>/dev/null || true # reaps it when this shell started it
  jq -e '.format == "agentforge.sensor.receiver_summary"' "$delivery_dir/$name-summary.json" \
    >/dev/null 2>&1
}

# delivery_write_config SOURCE_KIND PORT CONFIG_VERSION [EXTRA_DELIVERY_MEMBERS [EXTRA_SPOOL_MEMBERS]]:
# writes DIR/collector.json, a configuration 1.3: source SOURCE_KIND (linux_ebpf for the loader,
# mock for the mock collector), the spool in DIR/spool, lifecycle records with a heartbeat every
# second, and delivery over TLS 1.3 to 127.0.0.1:PORT with the development PKI. Every other
# delivery and spool setting keeps its default unless EXTRA_DELIVERY_MEMBERS or EXTRA_SPOOL_MEMBERS
# (JSON members) change it: a shorter backoff in the portable tests, a small spool budget in the
# spool-full runs. The loader takes only the spool, delivery and lifecycle settings from it; its
# ring buffer and queue stay those of the tool.
delivery_write_config() {
  local kind=$1 port=$2 version=$3 extra=${4:-} spool_extra=${5:-}
  [[ -z "$extra" ]] || extra=",$extra"
  [[ -z "$spool_extra" ]] || spool_extra=",$spool_extra"
  cat >"$delivery_dir/collector.json" <<EOF
{"schema":"agentforge.sensor.config","schema_version":"1.3","config_version":"$version",
 "collector_id":"$delivery_collector","profile":"development","source":{"kind":"$kind"},
 "pipeline":{"lifecycle_events":true,"heartbeat_interval_ms":1000},
 "spool":{"directory":"$delivery_dir/spool"$spool_extra},
 "delivery":{"host":"127.0.0.1","port":$port,"server_name":"localhost",
  "ca_file":"$delivery_dir/pki/ca.crt",
  "cert_file":"$delivery_dir/pki/collector-$delivery_collector.crt",
  "key_file":"$delivery_dir/pki/collector-$delivery_collector.key"$extra}}
EOF
}

# delivery_export EVENTS_OUT LIFECYCLE_OUT: exports what the receiver's log holds for the collector
# (forge-sensor-receiver-export, read-only): data events to EVENTS_OUT, lifecycle records to
# LIFECYCLE_OUT, the report to DIR/export-report.json. Run it after the receiver stopped.
delivery_export() {
  "$delivery_export_bin" --state-dir "$delivery_dir/receiver" --collector "$delivery_collector" \
    --events-out "$1" --lifecycle-out "$2" --report-out "$delivery_dir/export-report.json" \
    >/dev/null
}

# delivery_facts SUMMARY: prints, as one JSON line, what the reconciliation needs from a collector's
# summary: the loader's (forge_sensor_smoke --summary-out, member "delivery") or the mock
# collector's (forge-sensor-mock-collector --summary). A missing member becomes null and fails the
# checks that need it.
delivery_facts() {
  jq -c 'if has("delivery") then
           {collector_id, boot_id: .delivery.stream.boot_id,
            stream_epoch: .delivery.stream.stream_epoch,
            stream_nonce: .delivery.stream.stream_nonce,
            last_sequence: .delivery.stream.last_sequence, drained: .delivery.drained,
            sender: .delivery.sender, spool_loss: .delivery.spool_loss,
            transport_loss: .delivery.transport_loss}
         else
           {collector_id, boot_id, stream_epoch, stream_nonce, last_sequence, drained, sender,
            spool_loss: .loss.spool, transport_loss: .loss.transport}
         end' "$1"
}

# delivery_check FACTS LIFECYCLE MIN_HEARTBEATS [EXPECT]: the reconciliation of one collector run
# (delivery-check.jq) against DIR/export-report.json and the exported lifecycle file. EXPECT is
# none (the default: no loss anywhere) or spool (a full spool dropped records: that loss, and no
# other, must be reported and marked exactly). Prints a PASS or FAIL line per check; returns 1
# when any check fails or the inputs cannot be read.
delivery_check() {
  local facts=$1 lifecycle=$2 heartbeats=$3 expect=${4:-none} out
  out="$(jq -nr --argjson f "$facts" --argjson min_heartbeats "$heartbeats" --arg expect "$expect" \
    --slurpfile e "$delivery_dir/export-report.json" --rawfile l "$lifecycle" \
    -f "$delivery_lib_dir/delivery-check.jq")" || {
    echo "FAIL the delivery inputs could not be read"
    return 1
  }
  delivery_print_checks "$out"
}

# delivery_check_crashed BOOT_ID EPOCH LIFECYCLE: the check of a stream whose collector was killed
# (delivery-check-crashed.jq). Prints and returns as delivery_check.
delivery_check_crashed() {
  local boot=$1 epoch=$2 lifecycle=$3 out
  out="$(jq -nr --arg collector "$delivery_collector" --arg boot "$boot" --argjson epoch "$epoch" \
    --slurpfile e "$delivery_dir/export-report.json" --rawfile l "$lifecycle" \
    -f "$delivery_lib_dir/delivery-check-crashed.jq")" || {
    echo "FAIL the delivery inputs could not be read"
    return 1
  }
  delivery_print_checks "$out"
}

# delivery_print_checks OUT: prints a checker's lines (OUT) and returns 1 when one is a FAIL. A
# checker that printed no PASS line checked nothing, so that prints a FAIL line too: the lab
# scripts judge a report by its FAIL and PASS lines, not by this status (DC-SEN-039).
delivery_print_checks() {
  [[ -z "$1" ]] || printf '%s\n' "$1"
  if ! grep -q '^PASS' <<<"$1"; then
    echo "FAIL the checker printed no PASS line"
    return 1
  fi
  ! grep -q '^FAIL' <<<"$1"
}

# delivery_check_receiver NAME: one line about a receiver instance's summary: it stopped cleanly,
# never reached a crash point and refused no batch. Returns 1 otherwise.
delivery_check_receiver() {
  local name=$1 summary="$delivery_dir/$1-summary.json"
  if jq -e '.format == "agentforge.sensor.receiver_summary" and .crash_point_reached == false
            and ([.batches.rejected[]] | add) == 0' "$summary" >/dev/null 2>&1; then
    echo "PASS receiver $name stopped cleanly and refused no batch ($(jq -c '{accepted: .batches.accepted, duplicate: .batches.duplicate, sessions: .sessions}' "$summary"))"
  else
    echo "FAIL receiver $name stopped cleanly and refused no batch: $(jq -c '{crash_point_reached, batches}' "$summary" 2>/dev/null || echo 'no summary')"
    return 1
  fi
}

# delivery_line OK NAME DETAIL: prints "PASS NAME" when OK is 1; otherwise prints
# "FAIL NAME: DETAIL" and returns 1.
delivery_line() {
  if [[ "$1" == 1 ]]; then
    echo "PASS $2"
  else
    echo "FAIL $2: $3"
    return 1
  fi
}

# delivery_flag COMMAND...: prints 1 when COMMAND succeeds and 0 otherwise, and nothing else: the
# value for delivery_line. COMMAND's standard output is discarded, because a predicate such as
# `jq -e` prints its value, and "true" followed by "1" is not 1 (DC-SEN-039: that made both health
# lines of live run 5 fail although their predicates held). COMMAND's standard error is kept, for
# diagnosis. Any failure of COMMAND, a jq parse, compile or runtime error included, prints 0.
delivery_flag() {
  if "$@" >/dev/null; then echo 1; else echo 0; fi
}

# The health stream a spool-full run is judged on (health.ndjson, one agentforge.sensor.health
# object per line) is usable only when it is not empty and every line is such an object with the
# fields the checks read: loss.spool as a canonical decimal string and extended_degraded_reasons as
# an array of strings. A line that is not JSON, or lacks one of them, makes the stream unusable;
# it is never read as "no loss" or "no spool_full".
delivery_health_usable='length > 0 and all(.[]; type == "object"
  and .schema == "agentforge.sensor.health"
  and (.loss | type) == "object"
  and (.loss.spool | type) == "string" and (.loss.spool | test("^(0|[1-9][0-9]*)$"))
  and (.extended_degraded_reasons | type) == "array"
  and all(.extended_degraded_reasons[]; type == "string"))'
# Exhaustion: a line reports spool_full together with a spool loss above zero.
delivery_health_exhausted='any(.[]; (.loss.spool | test("^[1-9][0-9]*$"))
  and any(.extended_degraded_reasons[]; . == "spool_full"))'
# Recovery: a line before the last reported spool_full, and the last line no longer does.
delivery_health_recovered='(.[:-1] | any(.[]; any(.extended_degraded_reasons[]; . == "spool_full")))
  and (.[-1] | any(.extended_degraded_reasons[]; . == "spool_full") | not)'

# delivery_check_spool_health HEALTH: the two lines of a spool-full run about the loader's health
# stream (HEALTH): the spool's exhaustion while the receiver was down, and its recovery by the
# last line. Both lines fail when HEALTH is missing, empty or unusable (delivery_health_usable).
# Returns 1 when either line fails.
delivery_check_spool_health() {
  local health=$1 exhausted=0 recovered=0 status=0
  local no_exhaustion="no health line with both"
  local no_recovery="it still does, or no earlier line reported spool_full"
  if [[ "$(delivery_flag jq -e -s "$delivery_health_usable" "$health")" == 1 ]]; then
    exhausted=$(delivery_flag jq -e -s "$delivery_health_exhausted" "$health")
    recovered=$(delivery_flag jq -e -s "$delivery_health_recovered" "$health")
  else
    no_exhaustion="the health stream is missing, empty, not JSON, or lacks schema, loss.spool or"
    no_exhaustion+=" extended_degraded_reasons"
    no_recovery=$no_exhaustion
  fi
  delivery_line "$exhausted" \
    "health reported spool_full and the spool's loss while the receiver was down" \
    "$no_exhaustion" || status=1
  delivery_line "$recovered" "the last health line no longer reports spool_full" "$no_recovery" ||
    status=1
  return "$status"
}

# delivery_finish EVENTS_OUT LIFECYCLE_OUT: after the collector's last run, stops the receiver,
# exports its log (delivery_export), removes the keys always and the stores only when the export
# succeeded (a failed export keeps them for diagnosis). Sets delivery_receiver_clean,
# delivery_export_ok, delivery_keys_removed and delivery_stores_removed to 1 or 0. Returns 0: the
# caller reads those (delivery_report_run).
delivery_finish() {
  delivery_receiver_clean=1
  delivery_stop_receiver || delivery_receiver_clean=0
  delivery_export_ok=1
  delivery_export "$1" "$2" || delivery_export_ok=0
  delivery_keys_removed=1
  delivery_remove_keys || delivery_keys_removed=0
  delivery_stores_removed=0
  if [[ $delivery_export_ok -eq 1 ]]; then
    if delivery_remove_stores; then
      delivery_stores_removed=1
    fi
  else
    echo "delivery: the export of the receiver's log failed; the spool and the log stay in $delivery_dir" >&2
  fi
  return 0
}

# delivery_report_run FACTS LIFECYCLE MIN_HEARTBEATS RECEIVER_NAME [EXPECT]: the lines of a run's
# delivery report: what delivery_finish did, the last receiver instance's summary
# (delivery_check_receiver) and the reconciliation (delivery_check, with EXPECT). Returns 1 when
# any line is a FAIL.
delivery_report_run() {
  local facts=$1 lifecycle=$2 heartbeats=$3 name=$4 expect=${5:-none} status=0
  delivery_line "$delivery_export_ok" "the receiver's log was exported" "see the harness output" ||
    status=1
  delivery_line "$delivery_keys_removed" "the development PKI, private keys included, was removed" \
    "it remains in $delivery_dir/pki" || status=1
  delivery_line "$delivery_stores_removed" "the spool and the receiver's log were removed after the export" \
    "they remain in $delivery_dir (kept when the export failed)" || status=1
  delivery_line "$delivery_receiver_clean" "the last receiver instance stopped cleanly" \
    "see $delivery_dir" || status=1
  delivery_check_receiver "$name" || status=1
  if [[ $delivery_export_ok -eq 1 ]]; then
    delivery_check "$facts" "$lifecycle" "$heartbeats" "$expect" || status=1
  fi
  return "$status"
}

# delivery_remove_keys: stops a receiver still running and removes the development PKI (the
# private keys). The spool and the receiver's log stay, for a run whose export failed. Returns 1
# when the PKI could not be removed.
delivery_remove_keys() {
  delivery_stop_receiver >/dev/null 2>&1 || true
  rm -rf -- "$delivery_dir/pki"
  [[ ! -e "$delivery_dir/pki" ]]
}

# delivery_remove_stores: removes the spool and the receiver's log (run it once the export exists).
# Returns 1 when either remains.
delivery_remove_stores() {
  rm -rf -- "$delivery_dir/spool" "$delivery_dir/receiver"
  [[ ! -e "$delivery_dir/spool" && ! -e "$delivery_dir/receiver" ]]
}

# delivery_cleanup: delivery_remove_keys, then delivery_remove_stores. The exported files, the
# summaries and the reports stay. Returns 1 when something could not be removed.
delivery_cleanup() {
  delivery_remove_keys || return 1
  delivery_remove_stores
}
