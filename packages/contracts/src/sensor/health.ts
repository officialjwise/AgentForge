/**
 * Sensor health snapshot contract v1.2 (draft; 1.0 Phase 1A, 1.1 Phase 1B, 1.2 Phase 1C).
 *
 * Mirrors `schemas/sensor/health.v1.schema.json`, which is the source of truth. The native mirror
 * is `native/forge-sensor/include/agentforge/sensor/health.hpp`; tests in both languages check
 * that they stay in step.
 */

import type { CoverageReportV1 } from "./coverage";
import type { DecimalU64, SourceKind } from "./process-event";

export const HEALTH_SCHEMA_ID = "agentforge.sensor.health";
export const HEALTH_SCHEMA_MAJOR = 1;
/**
 * 1.1 (Phase 1B) adds `kernel_counters`. 1.2 (Phase 1C) adds `kernel_groups`, `coverage`,
 * `counters.normalizer.dropped_by_policy` and the `invalid_field_value` rejection code.
 */
export const HEALTH_SCHEMA_MINOR = 2;
/** Fields added in 1.1: optional in the schema, always sent (possibly `null`) by 1.1 writers. */
export const HEALTH_V1_1_FIELDS = ["kernel_counters"] as const;
/** Top-level fields added in 1.2: optional in the schema, always sent by 1.2 writers. */
export const HEALTH_V1_2_FIELDS = ["kernel_groups", "coverage"] as const;
export const HEALTH_V1_SCHEMA_FILE = "schemas/sensor/health.v1.schema.json";

export const HEALTH_STATES = [
  "starting",
  "running",
  "degraded",
  "stopping",
  "stopped",
  "failed",
] as const;
export type HealthState = (typeof HEALTH_STATES)[number];

export const DEGRADED_REASONS = [
  "hook_unavailable",
  "source_loss",
  "malformed_records",
  "normalization_failures",
  "queue_overflow",
  "sink_failures",
  "undrained_at_shutdown",
  "sequence_exhausted",
] as const;
export type DegradedReason = (typeof DEGRADED_REASONS)[number];

export const HOOK_STATUSES = ["attached", "unsupported", "failed", "not_attempted"] as const;
export type HookStatus = (typeof HOOK_STATUSES)[number];

/**
 * Rejection reasons of the raw_event_v1 wire parser that every record reports (1.0), in the
 * native enum's order.
 */
export const WIRE_PARSE_ERROR_CODES_V1_0 = [
  "truncated_header",
  "size_too_small",
  "size_too_large",
  "size_exceeds_buffer",
  "bad_magic",
  "unsupported_version",
  "unknown_type",
  "reserved_type",
  "size_mismatch",
  "unknown_flags",
  "nonzero_padding",
  "unterminated_comm",
  "filename_length_out_of_range",
  "unterminated_filename",
] as const;
/** Codes added in 1.2 (file and network records): optional keys of `rejected_by_code`. */
export const WIRE_PARSE_ERROR_CODES_V1_2 = ["invalid_field_value"] as const;
/** Every rejection reason, in the native enum's order. */
export const WIRE_PARSE_ERROR_CODES = [
  ...WIRE_PARSE_ERROR_CODES_V1_0,
  ...WIRE_PARSE_ERROR_CODES_V1_2,
] as const;
export type WireParseErrorCode = (typeof WIRE_PARSE_ERROR_CODES)[number];

export interface HookReportV1 {
  name: string;
  status: HookStatus;
  detail: string;
}

export interface HealthCountersV1 {
  source: {
    received: DecimalU64;
    dropped_at_source: DecimalU64;
    malformed: DecimalU64;
    poll_errors: DecimalU64;
  };
  parser: {
    accepted: DecimalU64;
    rejected: DecimalU64;
    rejected_by_code: Record<(typeof WIRE_PARSE_ERROR_CODES_V1_0)[number], DecimalU64> &
      Partial<Record<(typeof WIRE_PARSE_ERROR_CODES_V1_2)[number], DecimalU64>>;
  };
  normalizer: {
    normalized: DecimalU64;
    filtered: DecimalU64;
    failed: DecimalU64;
    /** 1.2: file events the redaction policy dropped. Not loss. */
    dropped_by_policy?: DecimalU64;
  };
  sequencer: { sequenced: DecimalU64; exhausted_drops: DecimalU64 };
  queue: {
    capacity: DecimalU64;
    depth: DecimalU64;
    high_watermark: DecimalU64;
    pushed: DecimalU64;
    popped: DecimalU64;
    dropped_newest: DecimalU64;
    dropped_oldest: DecimalU64;
    block_timeouts: DecimalU64;
    rejected_closed: DecimalU64;
    cleared: DecimalU64;
  };
  sink: {
    submitted: DecimalU64;
    accepted: DecimalU64;
    rejected: DecimalU64;
    failed_submissions: DecimalU64;
    failed_flushes: DecimalU64;
  };
}

/**
 * Counters of a kernel source's programs since its last start (1.1). They reconcile as
 * `seen = filtered + thread_exits_ignored + emitted + rb_reserve_failed`; `read_errors` counts
 * emitted records with at least one field the kernel could not read.
 */
export interface KernelCountersV1 {
  seen: DecimalU64;
  filtered: DecimalU64;
  thread_exits_ignored: DecimalU64;
  emitted: DecimalU64;
  rb_reserve_failed: DecimalU64;
  read_errors: DecimalU64;
}

/**
 * Counters of the file programs (1.2). `enter_seen = enter_filtered + stored + store_failed` and
 * `exit_seen = exit_filtered + exit_without_enter + skipped_by_mode + emitted + rb_reserve_failed`.
 */
export const FILE_KERNEL_COUNTERS = [
  "enter_seen",
  "enter_filtered",
  "stored",
  "store_failed",
  "exit_seen",
  "exit_filtered",
  "exit_without_enter",
  "skipped_by_mode",
  "emitted",
  "rb_reserve_failed",
  "read_errors",
  "compat_ignored",
] as const;
export type FileKernelCountersV1 = Record<(typeof FILE_KERNEL_COUNTERS)[number], DecimalU64>;

/**
 * Counters of the network program (1.2).
 * `seen = filtered + unattributed_transitions + intermediate + emitted + rb_reserve_failed`.
 */
export const NETWORK_KERNEL_COUNTERS = [
  "seen",
  "filtered",
  "unattributed_transitions",
  "intermediate",
  "emitted",
  "rb_reserve_failed",
  "track_failed",
  "read_errors",
] as const;
export type NetworkKernelCountersV1 = Record<(typeof NETWORK_KERNEL_COUNTERS)[number], DecimalU64>;

export interface MapOccupancyV1 {
  entries: DecimalU64;
  capacity: DecimalU64;
}

/** Kernel-side counters of the file and network hook groups (1.2). */
export interface KernelGroupCountersV1 {
  seq_allocated: DecimalU64;
  recursion_misses: DecimalU64;
  file: FileKernelCountersV1 | null;
  network: NetworkKernelCountersV1 | null;
  file_calls_map: MapOccupancyV1 | null;
  sockets_map: MapOccupancyV1 | null;
}

/** Every 1.0 field is present; `null` means unknown. */
export interface HealthSnapshotV1 {
  schema: typeof HEALTH_SCHEMA_ID;
  schema_version: string;
  collector_id: string;
  boot_id: string;
  stream_epoch: DecimalU64;
  source_kind: SourceKind;
  state: HealthState;
  degraded_reasons: DegradedReason[];
  hooks: HookReportV1[];
  counters: HealthCountersV1;
  last_sequence: DecimalU64 | null;
  previous_epoch_last_sequence: DecimalU64 | null;
  config_version: string | null;
  uptime_ns: DecimalU64;
  error: { code: string; message: string } | null;
  /** 1.1; absent only in 1.0 records, `null` for sources without a kernel part. */
  kernel_counters?: KernelCountersV1 | null;
  /** 1.2; `null` for sources without the file and network groups. */
  kernel_groups?: KernelGroupCountersV1 | null;
  /** 1.2; `null` for sources that do not report coverage. */
  coverage?: CoverageReportV1 | null;
}
