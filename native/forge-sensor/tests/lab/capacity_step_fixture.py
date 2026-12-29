"""A synthetic capacity step with known figures, for capacity-measures.test.py and the stand-ins of
capacity-step.test.sh. Nothing here is measured.

100 data events in every configuration. In I2 also 4 lifecycle records, in 4 batches:
  1  numbers 1 to 2     sensor_start, config_loaded; acknowledged before the load
  2  numbers 3 to 52    50 data events                              send 2 ms, append 5 ms
  3  numbers 53 to 103  a heartbeat and 50 data events              send 4 ms, append 9 ms
  4  numbers 104        sensor_stop, no data event
"""

import json

BOOT = "00000000-0000-4000-8000-0000000000aa"
NONCE = "0123456789abcdef0123456789abcdef"
COLLECTOR = "lab-forge-sensor"
EVENTS = 100
STREAM = {"boot_id": BOOT, "stream_epoch": "1", "stream_nonce": NONCE}
MS = 1_000_000


def moment(nanoseconds):
    seconds, rest = divmod(nanoseconds, 1_000_000_000)
    return {"utc": f"2026-01-01T{seconds // 3600 % 24:02d}:{seconds // 60 % 60:02d}:{seconds % 60:02d}"
                   f".{rest:09d}Z", "monotonic_ns": str(nanoseconds)}


def lifecycle(configuration):
    return 4 if configuration == "I2" else 0


def pipeline(configuration):
    total = str(EVENTS + lifecycle(configuration))
    return {"parser_accepted": str(EVENTS), "parser_rejected": "0", "filtered": "0",
            "dropped_by_policy": "0", "normalize_failed": "0", "sequenced": total,
            "queue_dropped": "0", "sink_accepted": total, "sink_rejected": "0"}


def summary(configuration, drain_end):
    names = ("kernel", "file_group", "network_group", "sequence_allocation", "kernel_to_userspace",
             "pipeline")
    result = {
        "schema": "agentforge.sensor.lab_smoke_summary", "schema_version": "1.4",
        "stop_reason": "SIGINT", "final_state": "stopped", "collector_id": COLLECTOR,
        "kernel_counters": {"emitted": "0", "rb_reserve_failed": "0"},
        "kernel_groups": {
            "seq_allocated": str(EVENTS), "recursion_misses": "0",
            "file": {"enter_filtered": "40", "stored": str(EVENTS), "store_failed": "0",
                     "exit_without_enter": "1", "skipped_by_mode": "0", "emitted": str(EVENTS),
                     "rb_reserve_failed": "0", "compat_ignored": "0"},
            "network": {"emitted": "0", "rb_reserve_failed": "0", "track_failed": "0"}},
        "kernel_seq_gaps": "0", "undelivered_at_stop": "0",
        "source_counters": {"received": str(EVENTS), "dropped_at_source": "0", "malformed": "0"},
        "pipeline": pipeline(configuration), "degraded_reasons": [],
        "reconciliation": {name: True for name in names},
        "window": {"stop_requested": moment(drain_end - MS), "drain_end": moment(drain_end)},
        "queue": {"capacity": 4096, "policy": "drop_newest"}}
    if configuration == "I2":
        result["delivery"] = {
            "stream": {**STREAM, "last_sequence": "104"}, "drained": True,
            "sender": {"connect_attempts": 1, "sessions": 1, "reconnects": 0, "batches_sent": 4,
                       "loss_batches_sent": 0, "durable_acks": 4, "non_durable_acks": 0,
                       "duplicates": 0, "settled_by_coverage": 0, "retryable_rejections": 0,
                       "quarantined": 0, "quarantined_events": 0, "unsendable_records": 0,
                       "settle_failures": 0, "pending_records": 0},
            "spool_loss": "0", "transport_loss": "0", "degraded_reasons": [], "spool": None,
            "latency_log": {"samples": 4, "not_kept": 0, "lifecycle_numbers_not_kept": 0}}
    return result


def health(configuration):
    """Two records: one before the hooks are attached, and the stopped one."""
    def record(uptime_ms, state, total, kernel):
        return {"schema": "agentforge.sensor.health", "boot_id": BOOT, "stream_epoch": "1",
                "state": state, "uptime_ns": str(uptime_ms * MS),
                "counters": {"queue": {"capacity": "4096", "depth": "0", "high_watermark": "7",
                                       "pushed": str(total), "popped": str(total),
                                       "dropped_oldest": "0", "block_timeouts": "0"},
                             "normalizer": {"normalized": str(kernel or 0)},
                             "sequencer": {"sequenced": str(total), "exhausted_drops": "0"},
                             "sink": {"accepted": str(total)},
                             "lifecycle": {"generated": str(total - (kernel or 0))}},
                "kernel_groups": None if kernel is None else {"seq_allocated": str(kernel)}}
    return [record(0, "starting", 0, None),
            record(1000, "stopped", EVENTS + lifecycle(configuration), EVENTS)]


def events(cgroup):
    return [{"schema": "agentforge.sensor.file_event", "operation": "open", "cgroup_id": cgroup}
            for _ in range(EVENTS)]


def lifecycle_records():
    return [{**STREAM, "sequence": sequence, "lifecycle_type": kind,
             "loss": {"spool": "0", "transport": "0"} if kind == "sensor_stop" else None}
            for sequence, kind in (("1", "sensor_start"), ("2", "config_loaded"),
                                   ("53", "heartbeat"), ("104", "sensor_stop"))]


def latency(load_start):
    lines = []
    for number, (first, last, data, records, acked, send, append) in enumerate((
            (1, 2, 0, 2, load_start - MS, 1, 1), (3, 52, 50, 0, load_start + 20 * MS, 2, 5),
            (53, 103, 50, 1, load_start + 40 * MS, 4, 9), (104, 104, 0, 1, load_start + 60 * MS, 1, 1))):
        lines.append({
            "schema": "agentforge.sensor.lab_delivery_latency", "schema_version": "1.0",
            "batch_id": f"{number:032x}", "stream_epoch": "1", "first_sequence": str(first),
            "last_sequence": str(last), "data_events": data, "lifecycle_records": records,
            "loss_marker": False, "events_lost": 0, "duplicate": False, "current_boot": True,
            "created_monotonic_ns": str(acked - append * MS),
            "send_start_monotonic_ns": str(acked - send * MS),
            "sent_monotonic_ns": str(acked - send * MS + 1000), "acked_monotonic_ns": str(acked),
            "spool_answer": "applied"})
    return lines


def stream_state():
    return {"streams": [{"collector_id": COLLECTOR, **STREAM, "highest_contiguous_sequence": "104",
                         "ranges": []}]}


def export_report():
    return {"format": "agentforge.sensor.receiver_export", "version": 2, "collector_id": COLLECTOR,
            "batches": {"new": 4, "duplicate": 0, "rejected": 0, "other_collectors": 0},
            "records": {"events": EVENTS, "lifecycle": 4},
            "loss_markers": {"count": 0, "sequences": 0, "listed": [], "truncated": False},
            "streams": [{**STREAM, "batches": 4, "events": EVENTS, "lifecycle": 4,
                         "loss_marked_sequences": 0, "first_sequence": "1", "last_sequence": "104",
                         "out_of_order_batches": 0}],
            "stream_state": stream_state()}


def receiver_summary():
    codes = ("frame_empty", "frame_too_large", "unknown_message_type", "malformed_message",
             "unexpected_message", "unsupported_version", "unknown_collector", "collector_id_mismatch",
             "batch_too_large", "heartbeat_timeout", "server_busy", "shutting_down", "internal_error")
    return {
        "format": "agentforge.sensor.receiver_summary", "version": 2, "crash_point_reached": False,
        "sessions": {"connections_accepted": 1, "accept_failures": 0, "refused_busy": 0, "started": 1,
                     "established": 1, "epoch_reused": 0, "active": 0, "hello_timeouts": 0,
                     "connection_failures": 0,
                     "ended": {"peer_closed": 0, "error_received": 1, "error_sent": 0,
                               "hello_timeout": 0, "connection_failed": 0, "crash_point": 0,
                               "aborted": 0}},
        "batches": {"accepted": 4, "duplicate": 0, "bytes_stored": 4096, "rejected": {
            "invalid_batch": 0, "collector_mismatch": 0, "sequence_overlap": 0, "batch_too_large": 0,
            "stream_limit_exceeded": 0, "range_limit_exceeded": 0, "storage_unavailable": 0}},
        "heartbeats": {"sent": 0, "received": 0, "timeouts": 0},
        "errors_sent": {code: 0 for code in codes},
        "errors_received": {code: int(code == "shutting_down") for code in codes},
        "store": {"recovery": {"collectors": 0, "segments": 0, "entries": 0, "bytes": 0},
                  "run": {"batches_stored": 4, "bytes_written": 4096, "segments_created": 1,
                          "storage_failures": 0, "capacity_rejections": 0}},
        "stream_state": stream_state(),
        "session_records": {"limit": 1024, "overflow": 0, "listed": [{
            "index": 1, "session_id": "0" * 32, "collector_id": COLLECTOR, **STREAM,
            "hello_ack_sent": True, "end_reason": "error_received", "error": "shutting_down",
            "batches": {"accepted": 4, "duplicate": 0, "rejected": 0}}]}}


def load_record(start, end):
    return {"schema": "agentforge.sensor.lab_open_rate", "schema_version": "1.1",
            "requested_per_second": EVENTS, "requested_seconds": 1, "opens": EVENTS, "failed": 0,
            "elapsed_ns": end - start, "achieved_per_second": EVENTS, "max_backlog_opens": 1,
            "met_requested_rate": True, "start": moment(start), "end": moment(end)}


def control_record(start, end, planned=30, operations=30, stopped=True):
    return {"schema": "agentforge.sensor.lab_control", "schema_version": "1.0", "rate_per_second": 10,
            "planned": planned, "operations": operations, "failed": 0, "stopped_by_file": stopped,
            "pid": 77, "start": moment(start), "end": moment(end)}


def json_lines(values):
    return "".join(json.dumps(value) + "\n" for value in values)
