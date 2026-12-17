/**
 * Sensor process event contract v1.2 (draft; 1.0 in Phase 0B, optional 1.1 fields in Phase 1A,
 * optional workload attribution details in Phase 1D).
 *
 * Mirrors `schemas/sensor/process-event.v1.schema.json`, which is the source of truth. The native
 * mirror is `native/forge-sensor/include/agentforge/sensor/event.hpp`; tests in both languages
 * check that the three stay in step.
 */

export const PROCESS_EVENT_SCHEMA_ID = "agentforge.sensor.process_event";
export const PROCESS_EVENT_SCHEMA_MAJOR = 1;
export const PROCESS_EVENT_SCHEMA_MINOR = 2;
export const PROCESS_EVENT_V1_SCHEMA_FILE = "schemas/sensor/process-event.v1.schema.json";

/** Upper bound for every 64-bit decimal-string field (2^64 - 1). */
export const MAX_U64 = 18446744073709551615n;
/** `process.comm` limit, in bytes of UTF-8 (not characters). */
export const MAX_COMM_BYTES = 16;
/** Length limit for `collector_id` and `synthetic_workload_id`. */
export const MAX_IDENTIFIER_LENGTH = 128;

/** Optional fields added in 1.1; absent from 1.0 records. Every 1.0 field is required. */
export const PROCESS_EVENT_V1_1_FIELDS = [
  "workload",
  "config_version",
  "time_uncertainty_ns",
] as const;

/** How a workload identity was determined (1.1). */
export const RESOLUTION_METHODS = ["static_cgroup_map", "none"] as const;
export type ResolutionMethod = (typeof RESOLUTION_METHODS)[number];

/**
 * Optional members of the workload block added in Phase 1D (process 1.2, file and network 1.1).
 * The block is shared by the three event contracts.
 */
export const WORKLOAD_ATTRIBUTION_FIELDS = [
  "attribution_method",
  "confidence",
  "workload_class",
  "workspace_id",
  "run_id",
  "container_id",
] as const;

/** How an attribution was made (Phase 1D). Never used for authorization. */
export const ATTRIBUTION_METHODS = [
  "configured_cgroup",
  "cgroup_path_pattern",
  "proc_lookup",
  "unknown",
] as const;
export type AttributionMethod = (typeof ATTRIBUTION_METHODS)[number];

export const ATTRIBUTION_CONFIDENCES = ["high", "medium", "low", "none"] as const;
export type AttributionConfidence = (typeof ATTRIBUTION_CONFIDENCES)[number];

/** Class the workload registry declares for a workload (Phase 1D). */
export const WORKLOAD_CLASSES = ["build_test", "deployed", "synthetic_test"] as const;
export type WorkloadClass = (typeof WORKLOAD_CLASSES)[number];

export const EVENT_TYPES = ["process_exec", "process_exit"] as const;
export type ProcessEventType = (typeof EVENT_TYPES)[number];

/** Nothing outside a real kernel adapter may emit `live_kernel`; fixtures use `synthetic_fixture`. */
export const SOURCE_KINDS = ["synthetic_fixture", "mock", "live_kernel"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** Unsigned 64-bit integer as a canonical decimal string, for example `"1000050000"`. */
export type DecimalU64 = string;

export interface ProcessInfoV1 {
  pid: number;
  start_time_ns: DecimalU64;
  uid: number;
  /** At most 16 bytes of UTF-8; `null` means unknown. */
  comm: string | null;
}

export interface ProcessRefV1 {
  pid: number;
  start_time_ns: DecimalU64;
}

/** Every field is present; `null` always means unknown. */
export interface ProcessEventV1 {
  schema: typeof PROCESS_EVENT_SCHEMA_ID;
  schema_version: string;
  event_type: ProcessEventType;
  source_kind: SourceKind;
  collector_id: string;
  boot_id: string;
  stream_epoch: DecimalU64;
  sequence: DecimalU64;
  monotonic_ns: DecimalU64;
  observed_time_utc: string | null;
  process: ProcessInfoV1;
  /** `null` means the parent is unknown, not that there is no parent. */
  parent: ProcessRefV1 | null;
  cgroup_id: DecimalU64 | null;
  exit_code: number | null;
  synthetic_workload_id: string | null;
  /** 1.1: workload attribution. */
  workload?: WorkloadV1;
  /** 1.1: sensor configuration version, or `null` when unknown. */
  config_version?: string | null;
  /** 1.1: bound on the error of `observed_time_utc` in nanoseconds, or `null` when unknown. */
  time_uncertainty_ns?: DecimalU64 | null;
}

/** 1.1: the workload an event is attributed to. `id` null means unknown, never "no workload". */
export interface WorkloadV1 {
  id: string | null;
  resolution_method: ResolutionMethod;
  /** Phase 1D (process 1.2, file and network 1.1); absent in earlier records. */
  attribution_method?: AttributionMethod;
  confidence?: AttributionConfidence;
  workload_class?: WorkloadClass | null;
  workspace_id?: string | null;
  run_id?: string | null;
  /** 64 lowercase hexadecimal digits recognized in the cgroup path; a hint, never authorization. */
  container_id?: string | null;
}

/**
 * Stable error codes shared by every reader of sensor fixtures (C++ and TypeScript) and listed in
 * `fixtures/sensor/expectations.json`. Never rename or reorder; add new codes at the end.
 */
export const FIXTURE_ERROR_CODES = [
  "io_error",
  "line_too_long",
  "too_many_records",
  "too_many_errors",
  "malformed_json",
  "duplicate_key",
  "unsupported_schema",
  "unsupported_schema_version",
  "missing_field",
  "unknown_field",
  "invalid_type",
  "invalid_value",
  "constraint_violation",
  "fixture_policy",
  "internal_error",
] as const;
export type FixtureErrorCode = (typeof FIXTURE_ERROR_CODES)[number];

/** Default bounds for fixture readers. Readers never buffer more than `maxLineBytes + 1` of a line. */
export const FIXTURE_READER_LIMITS = {
  maxLineBytes: 4096,
  maxRecords: 100_000,
  maxErrors: 1_000,
} as const;
