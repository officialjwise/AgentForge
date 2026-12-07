/**
 * Sensor health snapshot contract v1.0 (draft, Phase 1A).
 *
 * Mirrors `schemas/sensor/health.v1.schema.json`, which is the source of truth. The native mirror
 * is `native/forge-sensor/include/agentforge/sensor/health.hpp`; tests in both languages check
 * that they stay in step.
 */

import type { DecimalU64, SourceKind } from "./process-event";

export const HEALTH_SCHEMA_ID = "agentforge.sensor.health";
export const HEALTH_SCHEMA_MAJOR = 1;
export const HEALTH_SCHEMA_MINOR = 0;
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

/** Rejection reasons of the raw_event_v1 wire parser, in the native enum's order. */
export const WIRE_PARSE_ERROR_CODES = [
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
    rejected_by_code: Record<WireParseErrorCode, DecimalU64>;
  };
  normalizer: { normalized: DecimalU64; filtered: DecimalU64; failed: DecimalU64 };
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

/** Every field is present; `null` means unknown. */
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
}
