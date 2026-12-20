#!/usr/bin/env python3
"""Synthetic lab run directories for the public revalidation fixture test (DEC-1D-78, option A).

    python3 -I synthetic-run.py PROFILE OUT_DIR
    python3 -I synthetic-run.py spool-full-health OUT_FILE

PROFILE is smoke, signal or restart. OUT_DIR must not exist; the script creates it and writes
every file that revalidate-preserved-run.sh reads for that profile, in the layout the lab script
writes (run-summary.txt, summary.json or summary-2.json, events.ndjson, lifecycle.ndjson,
health.ndjson, the capability reports, the workload and control manifests, export-report.json
and delivery/ with the receiver's summary, output and export report).

Nothing here is, or is derived from, a recorded run. The records follow the published record
formats with values invented for the fixture: the collector is "fixture-collector", the
configuration version "synthetic-fixture", the boot ID, stream nonces, process IDs, cgroup IDs,
times and the binary digest are made-up constants. The files exist only in a temporary directory
for the duration of a test and are never committed. The source_kind field says live_kernel because
that is the label the lab check verifies; the fixture is not live evidence of anything.

The workload is the one of workload-exec-exit.sh with --runs 5: five true children, the exit-code
child (status 7), the nested shell (status 3) and its grandchild, and the workload's own exit,
17 events. A restart profile delivers them in a first stream epoch whose collector was killed
(no sensor_stop, no summary.json) and a second epoch from the restarted collector with lifecycle
records only.

spool-full-health writes a health stream of the shape a spool-full run produces
(delivery-health.test.sh, scenario C): 25 lines; the receiver unreachable from line 5, the spool
filling one record per line; spool_full and a growing spool loss on lines 16 and 17; the receiver
back on line 18 while spool_full still holds; from line 19 only the spool loss remains, to the
stop on line 25.

Exit codes: 0 written, 2 usage error.
"""

import hashlib
import json
import os
import sys

COLLECTOR = "fixture-collector"
CONFIG = "synthetic-fixture"
BOOT = "5f1c7e00-0000-4000-8000-00000000f001"
NONCES = {1: "f1c7f1c7000000000000000000000001", 2: "f1c7f1c7000000000000000000000002"}
DIGEST = "sha256:" + hashlib.sha256(b"agentforge synthetic fixture binary").hexdigest()
KERNEL = "0.0.0-synthetic-fixture"
ARCH = "aarch64"
UID = 1000
CGROUP = "7001"
CONTROL_CGROUP = "7002"
WORKLOAD_PID = 41000
WORKLOAD_PARENT = 40900
TRUE_PIDS = [41001, 41002, 41003, 41004, 41005]
EXIT_CHILD = 41006
NESTED = 41007
GRANDCHILD = 41008
CONTROL_PIDS = [42001, 42002, 42003, 42004, 42005, 42006, 42007]
HOOKS_REQUIRED = ["tp_btf/sched_process_exec", "tp_btf/sched_process_exit"]
CAPABILITIES = ["cap_perfmon", "cap_bpf"]
NOT_OBSERVED = [
    "file_content", "file_read_write_data", "file_descriptor_operations", "mmap", "io_uring",
    "splice_sendfile_copy_file_range", "path_resolution", "other_path_syscalls",
    "compat_32bit_syscalls", "tcp_inbound_accept", "tcp_connect_errno", "udp", "unix_sockets",
    "raw_and_packet_sockets", "packet_payloads", "tls_content", "dns_names", "http_metadata",
]
PARSER_CODES = [
    "truncated_header", "size_too_small", "size_too_large", "size_exceeds_buffer", "bad_magic",
    "unsupported_version", "unknown_type", "reserved_type", "size_mismatch", "unknown_flags",
    "nonzero_padding", "unterminated_comm", "filename_length_out_of_range",
    "unterminated_filename", "invalid_field_value",
]
ERROR_CODES = [
    "frame_empty", "frame_too_large", "unknown_message_type", "malformed_message",
    "unexpected_message", "unsupported_version", "unknown_collector", "collector_id_mismatch",
    "batch_too_large", "heartbeat_timeout", "server_busy", "shutting_down", "internal_error",
]
BASE_NS = 7_000_000_000_000  # monotonic time of the first collector start


def dump(value):
    return json.dumps(value, separators=(",", ":"))


def utc(ns):
    """A made-up wall-clock time for monotonic time NS (fixed offset, nanosecond precision)."""
    seconds, frac = divmod(ns - BASE_NS, 1_000_000_000)
    minute, second = divmod(seconds, 60)
    return "2000-01-01T00:%02d:%02d.%09dZ" % (minute % 60, second, frac)


def hooks(status):
    return [{"name": name, "status": status, "detail": "required"} for name in HOOKS_REQUIRED]


def coverage(status):
    def op(operation, via, s):
        return {"operation": operation, "via": via, "status": s}

    return {
        "architecture": ARCH,
        "file_open_mode": "all",
        "operations": [
            op("process_exec", "sched_process_exec", status),
            op("process_exit", "sched_process_exit", status),
            op("file_open", "openat", "not_attempted"),
            op("file_open", "openat2", "not_attempted"),
            op("file_open", "open", "not_applicable"),
            op("file_open", "creat", "not_applicable"),
            op("file_unlink", "unlinkat", "not_attempted"),
            op("file_unlink", "unlink", "not_applicable"),
            op("file_rename", "renameat", "not_attempted"),
            op("file_rename", "renameat2", "not_attempted"),
            op("file_rename", "rename", "not_applicable"),
            op("tcp_connect", "inet_sock_set_state", "not_attempted"),
            op("tcp_established", "inet_sock_set_state", "not_attempted"),
            op("tcp_close", "inet_sock_set_state", "not_attempted"),
        ],
        "not_observed": NOT_OBSERVED,
    }


def zero_loss():
    return {"kernel": "0", "staging": "0", "pipeline": "0", "spool": "0", "transport": "0"}


# --- The workload's events ----------------------------------------------------------------------
def workload_events(epoch, first_ns, mode):
    """The 17 events of the workload, sequences 3 to 19 of EPOCH."""
    start = {WORKLOAD_PID: first_ns - 5_000_000_000, WORKLOAD_PARENT: first_ns - 9_000_000_000}
    plan = []  # (type, pid, comm, parent pid, exit_code)
    for pid in TRUE_PIDS:
        plan += [("process_exec", pid, "true", WORKLOAD_PID, None),
                 ("process_exit", pid, "true", WORKLOAD_PID, 0)]
    plan += [("process_exec", EXIT_CHILD, "sh", WORKLOAD_PID, None),
             ("process_exit", EXIT_CHILD, "sh", WORKLOAD_PID, 7 << 8),
             ("process_exec", NESTED, "sh", WORKLOAD_PID, None),
             ("process_exec", GRANDCHILD, "true", NESTED, None),
             ("process_exit", GRANDCHILD, "true", NESTED, 0),
             ("process_exit", NESTED, "sh", WORKLOAD_PID, 3 << 8),
             ("process_exit", WORKLOAD_PID, "bash", WORKLOAD_PARENT, 0)]
    events = []
    ns = first_ns
    for index, (kind, pid, comm, parent, code) in enumerate(plan):
        ns += 250_000
        if kind == "process_exec":
            start[pid] = ns - 100_000
        events.append({
            "schema": "agentforge.sensor.process_event", "schema_version": "1.2",
            "event_type": kind, "source_kind": "live_kernel", "collector_id": COLLECTOR,
            "boot_id": BOOT, "stream_epoch": str(epoch), "sequence": str(3 + index),
            "monotonic_ns": str(ns), "observed_time_utc": utc(ns),
            "process": {"pid": pid, "start_time_ns": str(start[pid]), "uid": UID, "comm": comm},
            "parent": {"pid": parent, "start_time_ns": str(start[parent])},
            "cgroup_id": CGROUP, "exit_code": code,
            "synthetic_workload_id": "lab-exec-exit-" + mode,
            "workload": {"id": "lab-exec-exit-" + mode, "resolution_method": "static_cgroup_map",
                         "attribution_method": "configured_cgroup", "confidence": "high",
                         "workload_class": "synthetic_test", "workspace_id": None,
                         "run_id": None, "container_id": None},
            "config_version": CONFIG, "time_uncertainty_ns": "1000000",
        })
    return events


def lifecycle(epoch, kind, sequence, ns, uptime=None):
    record = {
        "schema": "agentforge.sensor.lifecycle_event", "schema_version": "1.0",
        "lifecycle_type": kind, "source_kind": "live_kernel", "collector_id": COLLECTOR,
        "boot_id": BOOT, "stream_epoch": str(epoch), "sequence": str(sequence),
        "monotonic_ns": str(ns), "observed_time_utc": utc(ns), "config_version": CONFIG,
        "build": None, "hooks": None, "hook_change": None, "loss_marker": None, "loss": None,
        "uptime_ns": None,
    }
    if kind in ("sensor_start", "config_loaded"):
        record["build"] = {"binary_digest": DIGEST, "kernel_release": KERNEL, "architecture": ARCH}
    if kind == "sensor_start":
        record["hooks"] = hooks("attached")
    if kind in ("heartbeat", "sensor_stop"):
        record["loss"] = zero_loss()
        record["uptime_ns"] = str(uptime)
    return record


# --- Health ------------------------------------------------------------------------------------
def health(epoch, state, uptime, *, attached, events=0, sequenced=0, lifecycle_generated=0,
           kernel=None, last_sequence=None, batches=0, spool_records=0):
    """One health line. KERNEL is (seen, filtered, emitted) once the hooks are attached."""
    started = state in ("starting", "degraded")
    counters = {
        "source": {"received": str(events), "dropped_at_source": "0", "malformed": "0",
                   "poll_errors": "0"},
        "parser": {"accepted": str(events), "rejected": "0",
                   "rejected_by_code": {code: "0" for code in PARSER_CODES}},
        "normalizer": {"normalized": str(events), "filtered": "0", "failed": "0",
                       "dropped_by_policy": "0"},
        "sequencer": {"sequenced": str(sequenced), "exhausted_drops": "0"},
        "queue": {"capacity": "4096", "depth": "0", "high_watermark": "2" if sequenced else "0",
                  "pushed": str(sequenced), "popped": str(sequenced), "dropped_newest": "0",
                  "dropped_oldest": "0", "block_timeouts": "0", "rejected_closed": "0",
                  "cleared": "0"},
        "sink": {"submitted": str(sequenced), "accepted": str(sequenced), "rejected": "0",
                 "failed_submissions": "0", "failed_flushes": "0"},
        "lifecycle": {"generated": str(lifecycle_generated)},
    }
    kernel_counters = None
    kernel_groups = None
    if attached:
        seen, filtered, emitted = kernel or (0, 0, 0)
        kernel_counters = {"seen": str(seen), "filtered": str(filtered),
                           "thread_exits_ignored": "0", "emitted": str(emitted),
                           "rb_reserve_failed": "0", "read_errors": "0"}
        kernel_groups = {"seq_allocated": str(emitted), "recursion_misses": "0", "file": None,
                         "network": None, "file_calls_map": None, "sockets_map": None}
    loss = zero_loss()
    if not attached:
        loss["kernel"] = None
    return {
        "schema": "agentforge.sensor.health", "schema_version": "1.3",
        "collector_id": COLLECTOR, "boot_id": BOOT, "stream_epoch": str(epoch),
        "source_kind": "live_kernel", "state": state, "degraded_reasons": [],
        "hooks": hooks("attached" if attached else "not_attempted"),
        "counters": counters,
        "last_sequence": None if last_sequence is None else str(last_sequence),
        "previous_epoch_last_sequence": None, "config_version": CONFIG,
        "uptime_ns": str(uptime), "error": None, "kernel_counters": kernel_counters,
        "kernel_groups": kernel_groups,
        "coverage": coverage("attached" if attached else "not_attempted"),
        "attach_attempted": attached, "loss": loss,
        "spool": {"bytes_used": str(2000 * sequenced), "bytes_limit": "67108864",
                  "records": str(spool_records),
                  "oldest_record_age_ms": "3" if spool_records else None},
        "delivery": {"batches_sent": str(batches), "batches_acked": str(batches), "retries": "0",
                     "reconnects": "0", "oldest_unacked_age_ms": None,
                     "ack_latency": {"window_ms": "0", "samples": "0", "p50_ms": None,
                                     "p95_ms": None, "p99_ms": None},
                     "end_to_end_latency": {"window_ms": "0", "samples": "0", "p50_ms": None,
                                            "p95_ms": None, "p99_ms": None}},
        "extended_degraded_reasons": ["transport_not_started"] if started else [],
        "binary_digest": DIGEST, "kernel_release": KERNEL, "architecture": ARCH,
        "profile": {"clock": "steady",
                    "producer": {"batches": str(events), "records": str(events),
                                 "poll_wait_ns": "0", "parse_ns": "0", "normalize_ns": "0",
                                 "sequence_ns": "0", "queue_push_ns": "0"},
                    "consumer": {"batches": str(sequenced), "events": str(sequenced),
                                 "sink_submit_ns": "0"}},
    }


def capability_report():
    return {
        "schema": "agentforge.sensor.capability_report", "schema_version": "1.1",
        "collector_id": COLLECTOR, "generated_by": "forge_sensor_smoke", "host_confirmed": True,
        "kernel_release": KERNEL, "architecture": ARCH, "boot_id": BOOT, "btf_present": True,
        "source_kind": "live_kernel", "hooks": hooks("attached"),
        "map_types": ["ringbuf", "hash", "percpu_array"], "ring_buffer_bytes": 262144,
        "cgroup_allowlist_size": 1,
        "capabilities": {"uid": UID, "euid": UID, "effective": CAPABILITIES,
                         "permitted": CAPABILITIES, "inheritable": CAPABILITIES,
                         "ambient": CAPABILITIES, "bounding_has_sys_admin": False},
        "libbpf_version": "0.0", "skeleton_bpftool_version": "0.0.0", "start": "ok",
        "start_error": None, "coverage": coverage("attached"),
        "hook_groups": {"file": "off", "network": "off"}, "redaction_policy_version": None,
    }


def sender(batches):
    return {"connect_attempts": 1, "sessions": 1, "reconnects": 0, "batches_sent": batches,
            "loss_batches_sent": 0, "durable_acks": batches, "non_durable_acks": 0,
            "duplicates": 0, "settled_by_coverage": 0, "retryable_rejections": 0,
            "quarantined": 0, "quarantined_events": 0, "unsendable_records": 0,
            "settle_failures": 0, "pending_records": 0}


def summary(epoch, stop_reason, last_sequence, batches, *, events, seen, filtered):
    return {
        "schema": "agentforge.sensor.lab_smoke_summary", "schema_version": "1.1",
        "result": "completed", "stop_reason": stop_reason, "host_confirmed": True,
        "kernel_release": KERNEL, "architecture": ARCH, "boot_id": BOOT,
        "collector_id": COLLECTOR, "stream_epoch": str(epoch), "source_kind": "live_kernel",
        "effective_capabilities": CAPABILITIES, "hooks": hooks("attached"),
        "hook_groups": {"file": "off", "network": "off"}, "file_open_mode": "all",
        "redaction_policy_version": None, "coverage": coverage("attached"),
        "kernel_counters": {"seen": str(seen), "filtered": str(filtered),
                            "thread_exits_ignored": "0", "emitted": str(events),
                            "rb_reserve_failed": "0", "read_errors": "0"},
        "kernel_groups": {"seq_allocated": str(events), "recursion_misses": "0", "file": None,
                          "network": None, "file_calls_map": None, "sockets_map": None},
        "kernel_seq_gaps": "0", "undelivered_at_stop": "0",
        "source_counters": {"received": str(events), "dropped_at_source": "0", "malformed": "0"},
        "pipeline": {"parser_accepted": str(events), "parser_rejected": "0", "filtered": "0",
                     "dropped_by_policy": "0", "normalize_failed": "0",
                     "sequenced": str(last_sequence), "queue_dropped": "0",
                     "sink_accepted": str(last_sequence), "sink_rejected": "0"},
        "last_sequence": str(last_sequence), "final_state": "stopped", "degraded_reasons": [],
        "reconciliation": {"kernel": True, "file_group": True, "network_group": True,
                           "sequence_allocation": True, "kernel_to_userspace": True,
                           "pipeline": True},
        "raw_capture": None, "bpf_descriptors_after_stop": 0, "cgroup_allowlist": [CGROUP],
        "delivery": {"stream": {"boot_id": BOOT, "stream_epoch": epoch,
                                "stream_nonce": NONCES[epoch], "last_sequence": last_sequence},
                     "drained": True, "sender": sender(batches), "spool_loss": 0,
                     "transport_loss": 0, "degraded_reasons": []},
    }


# --- The receiver ------------------------------------------------------------------------------
def stream_entry(epoch, batches, events, lifecycle_records, last_sequence):
    return {"boot_id": BOOT, "stream_epoch": str(epoch), "stream_nonce": NONCES[epoch],
            "batches": batches, "events": events, "lifecycle": lifecycle_records,
            "loss_marked_sequences": 0, "first_sequence": "1",
            "last_sequence": str(last_sequence), "out_of_order_batches": 0}


def stream_state(streams):
    return {"format": "agentforge.sensor.receiver_stream_state", "version": 2,
            "streams": [{"collector_id": COLLECTOR, "boot_id": BOOT,
                         "stream_epoch": s["stream_epoch"], "stream_nonce": s["stream_nonce"],
                         "highest_contiguous_sequence": s["last_sequence"], "ranges": []}
                        for s in streams]}


def export_report(streams):
    batches = sum(s["batches"] for s in streams)
    events = sum(s["events"] for s in streams)
    lifecycle_records = sum(s["lifecycle"] for s in streams)
    return {
        "format": "agentforge.sensor.receiver_export", "version": 2, "collector_id": COLLECTOR,
        "store": {"collectors": 1, "segments": 1, "entries": batches, "bytes": 2000 * batches,
                  "torn_entries_truncated": 0, "empty_segments_removed": 0,
                  "temporary_files_removed": 0, "duplicate_entries": 0,
                  "replay_rejected_entries": 0},
        "batches": {"new": batches, "duplicate": 0, "rejected": 0, "other_collectors": 0},
        "records": {"events": events, "lifecycle": lifecycle_records,
                    "by_schema": {"agentforge.sensor.lifecycle_event": lifecycle_records,
                                  "agentforge.sensor.process_event": events}},
        "loss_markers": {"count": 0, "sequences": 0, "listed": [], "truncated": False},
        "streams": streams,
        "stream_state": stream_state(streams),
    }


def receiver_summary(streams, sessions, ended):
    batches = sum(s["batches"] for s in streams)
    errors_received = {code: 0 for code in ERROR_CODES}
    errors_received["shutting_down"] = ended.get("error_received", 0)
    ends = {"peer_closed": 0, "error_received": 0, "error_sent": 0, "hello_timeout": 0,
            "connection_failed": 0, "crash_point": 0, "aborted": 0}
    ends.update(ended)
    return {
        "format": "agentforge.sensor.receiver_summary", "version": 1,
        "crash_point_reached": False,
        "sessions": {"connections_accepted": sessions, "accept_failures": 0, "refused_busy": 0,
                     "started": sessions, "established": sessions, "epoch_reused": 0,
                     "active": 0, "hello_timeouts": 0, "connection_failures": 0, "ended": ends},
        "batches": {"accepted": batches, "duplicate": 0,
                    "rejected": {"invalid_batch": 0, "collector_mismatch": 0,
                                 "sequence_overlap": 0, "batch_too_large": 0,
                                 "stream_limit_exceeded": 0, "range_limit_exceeded": 0,
                                 "storage_unavailable": 0},
                    "bytes_stored": 2000 * batches},
        "heartbeats": {"sent": 0, "received": 0, "timeouts": 0},
        "errors_sent": {code: 0 for code in ERROR_CODES},
        "errors_received": errors_received,
        "store": {"recovery": {"collectors": 0, "segments": 0, "entries": 0, "bytes": 0,
                               "torn_entries_truncated": 0, "empty_segments_removed": 0,
                               "temporary_files_removed": 0, "duplicate_entries": 0,
                               "replay_rejected_entries": 0},
                  "run": {"batches_stored": batches, "bytes_written": 2000 * batches,
                          "segments_created": 1, "storage_failures": 0,
                          "capacity_rejections": 0}},
        "stream_state": stream_state(streams),
    }


# --- Writing ----------------------------------------------------------------------------------
def write(path, text):
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)


def write_ndjson(path, records):
    write(path, "".join(dump(record) + "\n" for record in records))


def run_summary(mode, loader_exit, receiver_log, extra_runs, summary_line):
    lines = [
        "mode=" + mode,
        "delivery=1 receiver_outage=0 spool_full=0",
        "result=PASS",
        "commit=0000000000000000000000000000000000000000",
        "uncommitted_paths=0",
        "utc=20000101T000000Z",
        "host=synthetic-fixture",
        "architecture=" + ARCH,
        "kernel=" + KERNEL,
        "workload_runs=5",
        "loader_exit=%d expected=%d" % (loader_exit, loader_exit),
    ]
    lines += extra_runs
    lines += [
        "checker_exit=0",
        "delivery_checks_exit=0",
        "detach before: af_programs=0 af_maps=0 links=0",
        "detach after:  af_programs=0 af_maps=0 links=0",
        "detach_ok=1",
    ]
    if mode == "restart":
        lines.append("detach after the restart: af_programs=0 af_maps=0 links=0 detach2_ok=1")
    lines.append(dump(summary_line))
    lines.append(dump({"receiver_log": receiver_log}))
    return "\n".join(lines) + "\n"


def receiver_log(report):
    return {"batches": report["batches"],
            "records": {"events": report["records"]["events"],
                        "lifecycle": report["records"]["lifecycle"]},
            "loss_markers": {"count": 0, "sequences": 0},
            "streams": report["streams"]}


def manifests(out, mode):
    workload = ["workload_pid=%d" % WORKLOAD_PID, "uid=%d" % UID, "workload_cgroup_id=" + CGROUP]
    workload += ["true_pid=%d" % pid for pid in TRUE_PIDS]
    workload += ["exit_child_pid=%d" % EXIT_CHILD, "nested_pid=%d" % NESTED, "done=1"]
    write(os.path.join(out, "workload.manifest"), "\n".join(workload) + "\n")
    control = ["control_pid=%d" % CONTROL_PIDS[0], "control_cgroup_id=" + CONTROL_CGROUP]
    control += ["control_pid=%d" % pid for pid in CONTROL_PIDS[1:]]
    write(os.path.join(out, "control.manifest"), "\n".join(control) + "\n")
    write(os.path.join(out, "workload.pre"),
          "cgroup_path=/sys/fs/cgroup/synthetic-fixture.scope\ncgroup_id=%s\nworkload_pid=%d\n"
          % (CGROUP, WORKLOAD_PID))
    write(os.path.join(out, "workload.out"), "")


def receiver_files(out, report, sessions, ended):
    delivery = os.path.join(out, "delivery")
    os.mkdir(delivery)
    summary_json = receiver_summary(report["streams"], sessions, ended)
    write(os.path.join(delivery, "r1-summary.json"), dump(summary_json) + "\n")
    write(os.path.join(delivery, "r1.out"),
          "forge-sensor-test-receiver: store recovered: 0 collectors, 0 segments, 0 entries, "
          "0 torn entries truncated\nforge-sensor-test-receiver: listening on 127.0.0.1:40000\n"
          + dump(summary_json) + "\n")
    write(os.path.join(delivery, "r1.err"), "")
    write(os.path.join(delivery, "r1.port"), "40000\n")
    write(os.path.join(delivery, "export-report.json"), dump(report) + "\n")
    write(os.path.join(out, "export-report.json"), dump(report) + "\n")


def one_epoch(out, mode, stop_reason):
    """smoke and signal: one collector run, stopped by STOP_REASON, delivered in 3 batches."""
    start = BASE_NS
    events = workload_events(1, start + 10_000_000, mode)
    last_event = int(events[-1]["monotonic_ns"])
    records = [lifecycle(1, "sensor_start", 1, start), lifecycle(1, "config_loaded", 2, start + 1000),
               lifecycle(1, "heartbeat", 20, last_event + 900_000_000, uptime=1_000_000_000),
               lifecycle(1, "sensor_stop", 21, last_event + 1_200_000_000, uptime=1_300_000_000)]
    write_ndjson(os.path.join(out, "events.ndjson"), events)
    write_ndjson(os.path.join(out, "lifecycle.ndjson"), records)
    write_ndjson(os.path.join(out, "health.ndjson"), [
        health(1, "starting", 2000, attached=False),
        health(1, "degraded", 200_000_000, attached=True),
        health(1, "running", 1_100_000_000, attached=True, events=17, sequenced=20,
               lifecycle_generated=3, kernel=(47, 30, 17), last_sequence=20, batches=1),
        health(1, "stopping", 1_250_000_000, attached=True, events=17, sequenced=20,
               lifecycle_generated=3, kernel=(48, 31, 17), last_sequence=20, batches=1),
        health(1, "stopped", 1_350_000_000, attached=True, events=17, sequenced=21,
               lifecycle_generated=4, kernel=(49, 32, 17), last_sequence=21, batches=2,
               spool_records=1),
    ])
    write(os.path.join(out, "capability-report.json"), dump(capability_report()) + "\n")
    run = summary(1, stop_reason, 21, 3, events=17, seen=49, filtered=32)
    write(os.path.join(out, "summary.json"), dump(run) + "\n")
    report = export_report([stream_entry(1, 3, 17, 4, 21)])
    receiver_files(out, report, 1, {"error_received": 1})
    line = {key: run[key] for key in ("stop_reason", "source_kind", "effective_capabilities",
                                       "kernel_counters", "kernel_seq_gaps",
                                       "undelivered_at_stop", "last_sequence", "final_state",
                                       "degraded_reasons", "reconciliation",
                                       "bpf_descriptors_after_stop", "delivery")}
    write(os.path.join(out, "run-summary.txt"),
          run_summary(mode, 0, receiver_log(report), [], line))
    write(os.path.join(out, "loader.ready"), "%d\n" % 43000)
    write(os.path.join(out, "loader.finished"), "")


def restart(out):
    """restart: the first collector run is killed after the workload; the restarted one stops."""
    start = BASE_NS
    events = workload_events(1, start + 10_000_000, "restart")
    last_event = int(events[-1]["monotonic_ns"])
    killed_heartbeat = last_event + 900_000_000
    second = killed_heartbeat + 2_000_000_000
    records = [lifecycle(1, "sensor_start", 1, start), lifecycle(1, "config_loaded", 2, start + 1000),
               lifecycle(1, "heartbeat", 20, killed_heartbeat, uptime=1_000_000_000),
               lifecycle(2, "sensor_start", 1, second), lifecycle(2, "config_loaded", 2, second + 1000),
               lifecycle(2, "heartbeat", 3, second + 1_000_000_000, uptime=1_000_000_000),
               lifecycle(2, "heartbeat", 4, second + 2_000_000_000, uptime=2_000_000_000),
               lifecycle(2, "heartbeat", 5, second + 3_000_000_000, uptime=3_000_000_000),
               lifecycle(2, "sensor_stop", 6, second + 3_100_000_000, uptime=3_100_000_000)]
    write_ndjson(os.path.join(out, "events.ndjson"), events)
    write_ndjson(os.path.join(out, "lifecycle.ndjson"), records)
    write_ndjson(os.path.join(out, "health.ndjson"), [
        health(1, "starting", 2000, attached=False),
        health(1, "degraded", 200_000_000, attached=True),
        health(1, "running", 1_100_000_000, attached=True, events=17, sequenced=20,
               lifecycle_generated=3, kernel=(47, 30, 17), last_sequence=20, batches=1),
    ])
    write_ndjson(os.path.join(out, "health-2.ndjson"), [
        health(2, "starting", 2000, attached=False),
        health(2, "degraded", 200_000_000, attached=True),
        health(2, "running", 1_050_000_000, attached=True, sequenced=2, lifecycle_generated=2,
               kernel=(3, 3, 0), last_sequence=2, batches=1),
        health(2, "running", 2_050_000_000, attached=True, sequenced=3, lifecycle_generated=3,
               kernel=(5, 5, 0), last_sequence=3, batches=2),
        health(2, "running", 3_050_000_000, attached=True, sequenced=4, lifecycle_generated=4,
               kernel=(6, 6, 0), last_sequence=4, batches=3),
        health(2, "stopping", 3_080_000_000, attached=True, sequenced=5, lifecycle_generated=5,
               kernel=(7, 7, 0), last_sequence=5, batches=3),
        health(2, "stopped", 3_150_000_000, attached=True, sequenced=6, lifecycle_generated=6,
               kernel=(7, 7, 0), last_sequence=6, batches=3, spool_records=2),
    ])
    report_text = dump(capability_report()) + "\n"
    write(os.path.join(out, "capability-report.json"), report_text)
    write(os.path.join(out, "capability-report-2.json"), report_text)
    run = summary(2, "SIGINT", 6, 5, events=0, seen=7, filtered=7)
    write(os.path.join(out, "summary-2.json"), dump(run) + "\n")
    report = export_report([stream_entry(1, 2, 17, 3, 20), stream_entry(2, 5, 0, 6, 6)])
    receiver_files(out, report, 2, {"peer_closed": 1, "error_received": 1})
    line = {"restarted": {key: run[key] for key in ("stop_reason", "last_sequence",
                                                     "final_state", "degraded_reasons",
                                                     "delivery")}}
    write(os.path.join(out, "run-summary.txt"),
          run_summary("restart", 137, receiver_log(report),
                      ["restarted_loader_exit=0 expected=0"], line))
    write(os.path.join(out, "loader.ready"), "%d\n" % 43000)
    write(os.path.join(out, "loader-2.ready"), "%d\n" % 43001)
    write(os.path.join(out, "loader.finished"), "")


def spool_full_health(path):
    """The health stream of a spool-full run; see the module docstring."""
    lines = [health(1, "starting", 2000, attached=False),
             health(1, "degraded", 200_000_000, attached=True)]
    for number in range(3, 26):
        uptime = 200_000_000 + 1_000_000_000 * (number - 2)
        state = {24: "stopping", 25: "stopped"}.get(number, "running" if number < 5 else "degraded")
        line = health(1, state, uptime, attached=True, events=17, sequenced=min(number, 21),
                      lifecycle_generated=4, kernel=(49, 32, 17), last_sequence=min(number, 21),
                      batches=1)
        records = {16: 12, 17: 12, 25: 1}.get(number, number - 4 if 5 <= number <= 15 else 0)
        loss = {16: 1, 17: 3}.get(number, 5 if number >= 18 else 0)
        reasons = []
        if number in (16, 17, 18):
            reasons.append("spool_full")
        if loss:
            reasons.append("spool_loss")
        if 5 <= number <= 17:
            reasons.append("receiver_unreachable")
        line["extended_degraded_reasons"] = reasons
        line["loss"]["spool"] = str(loss)
        line["spool"]["records"] = str(records)
        line["spool"]["oldest_record_age_ms"] = "3" if records else None
        lines.append(line)
    write_ndjson(path, lines)


def main(argv):
    if len(argv) == 3 and argv[1] == "spool-full-health":
        if os.path.exists(argv[2]):
            sys.stderr.write("synthetic-run.py: %s exists\n" % argv[2])
            return 2
        spool_full_health(argv[2])
        return 0
    if len(argv) != 3 or argv[1] not in ("smoke", "signal", "restart"):
        sys.stderr.write("usage: synthetic-run.py smoke|signal|restart OUT_DIR\n"
                         "       synthetic-run.py spool-full-health OUT_FILE\n")
        return 2
    profile, out = argv[1], argv[2]
    if os.path.exists(out):
        sys.stderr.write("synthetic-run.py: %s exists\n" % out)
        return 2
    os.mkdir(out)
    manifests(out, profile)
    if profile == "restart":
        restart(out)
    else:
        one_epoch(out, profile, "SIGINT" if profile == "smoke" else "SIGTERM")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
