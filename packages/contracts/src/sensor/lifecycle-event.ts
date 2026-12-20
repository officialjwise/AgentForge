/**
 * Sensor lifecycle event contract v1.0 (draft, Phase 1D).
 *
 * Mirrors `schemas/sensor/lifecycle-event.v1.schema.json`, which is the source of truth. The
 * native mirror is `native/forge-sensor/include/agentforge/sensor/lifecycle.hpp`; the native
 * writer produces the shared fixture `fixtures/sensor/lifecycle/lifecycle-events.synthetic.v1.jsonl`.
 *
 * Lifecycle records share the stream (collector, boot, epoch, sequence) with the data events. They
 * describe the sensor, never a workload.
 */

import type { HookReportV1, HookStatus } from "./health";
import type { DecimalU64, SourceKind } from "./process-event";

export const LIFECYCLE_EVENT_SCHEMA_ID = "agentforge.sensor.lifecycle_event";
export const LIFECYCLE_EVENT_SCHEMA_MAJOR = 1;
export const LIFECYCLE_EVENT_SCHEMA_MINOR = 0;
export const LIFECYCLE_EVENT_V1_SCHEMA_FILE = "schemas/sensor/lifecycle-event.v1.schema.json";

/** In the native enum's order. */
export const LIFECYCLE_TYPES = [
  "sensor_start",
  "sensor_stop",
  "hook_status_change",
  "config_loaded",
  "loss_marker",
  "heartbeat",
] as const;
export type LifecycleType = (typeof LIFECYCLE_TYPES)[number];

/** Where a loss happened, from the kernel to the receiver, in the native enum's order. */
export const LOSS_STAGES = ["kernel", "staging", "pipeline", "spool", "transport"] as const;
export type LossStage = (typeof LOSS_STAGES)[number];

/** Heartbeat interval bounds of the sensor configuration (`pipeline.heartbeat_interval_ms`). */
export const HEARTBEAT_INTERVAL_MS = { min: 1000, max: 60000, default: 10000 } as const;

/**
 * Cumulative loss per stage since the sensor started the stream (lifecycle heartbeat and
 * sensor_stop, health 1.3 `loss`). `null`: the stage does not exist in this sensor.
 */
export interface LossByStageV1 {
  kernel: DecimalU64 | null;
  staging: DecimalU64;
  pipeline: DecimalU64;
  spool: DecimalU64 | null;
  transport: DecimalU64 | null;
}

export interface SensorBuildInfoV1 {
  /** `sha256:<64 lowercase hex>` of the sensor binary, or `null` when unknown. */
  binary_digest: string | null;
  kernel_release: string | null;
  architecture: string | null;
}

export interface HookStatusChangeV1 {
  hook: string;
  previous_status: HookStatus;
  status: HookStatus;
}

/** A sequence range (inclusive) when the lost sequence numbers are known, otherwise a count. */
export interface LossMarkerV1 {
  stage: LossStage;
  from_sequence: DecimalU64 | null;
  to_sequence: DecimalU64 | null;
  count: DecimalU64 | null;
  /** Open set of snake_case names, for example `ring_buffer_full`. */
  reason: string;
}

/** Every member is present; a member that does not apply to the type is `null`. */
export interface LifecycleEventV1 {
  schema: typeof LIFECYCLE_EVENT_SCHEMA_ID;
  schema_version: string;
  lifecycle_type: LifecycleType;
  source_kind: SourceKind;
  collector_id: string;
  boot_id: string;
  stream_epoch: DecimalU64;
  sequence: DecimalU64;
  monotonic_ns: DecimalU64;
  observed_time_utc: string | null;
  config_version: string | null;
  /** sensor_start, config_loaded. */
  build: SensorBuildInfoV1 | null;
  /** sensor_start. */
  hooks: HookReportV1[] | null;
  /** hook_status_change. */
  hook_change: HookStatusChangeV1 | null;
  /** loss_marker. */
  loss_marker: LossMarkerV1 | null;
  /** heartbeat, sensor_stop. */
  loss: LossByStageV1 | null;
  /** heartbeat, sensor_stop. */
  uptime_ns: DecimalU64 | null;
}

/** The members each type carries (non-null); the schema's `allOf` says the same. */
export const LIFECYCLE_MEMBERS_BY_TYPE: Readonly<
  Record<LifecycleType, readonly (keyof LifecycleEventV1)[]>
> = {
  sensor_start: ["build", "hooks"],
  sensor_stop: ["loss", "uptime_ns"],
  hook_status_change: ["hook_change"],
  config_loaded: ["build"],
  loss_marker: ["loss_marker"],
  heartbeat: ["loss", "uptime_ns"],
};

/**
 * Checks a schema-valid record for what JSON Schema cannot express: a loss marker's range is
 * ordered and agrees with its count. Returns the problems found (empty when none).
 */
export function lifecycleEventProblems(event: LifecycleEventV1): string[] {
  const problems: string[] = [];
  for (const member of LIFECYCLE_MEMBERS_BY_TYPE[event.lifecycle_type]) {
    if (event[member] === null) problems.push(`${event.lifecycle_type} requires ${member}`);
  }
  const marker = event.loss_marker;
  if (marker !== null && marker.from_sequence !== null && marker.to_sequence !== null) {
    const from = BigInt(marker.from_sequence);
    const to = BigInt(marker.to_sequence);
    if (from > to) problems.push("loss_marker.from_sequence is after to_sequence");
    if (marker.count !== null && BigInt(marker.count) !== to - from + 1n) {
      problems.push("loss_marker.count disagrees with the sequence range");
    }
  }
  return problems;
}
