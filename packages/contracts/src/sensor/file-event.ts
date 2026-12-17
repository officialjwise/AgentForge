/**
 * Sensor file event contract v1.1 (draft, Phase 1C; optional workload attribution details in
 * Phase 1D).
 *
 * Mirrors `schemas/sensor/file-event.v1.schema.json`, which is the source of truth. The native
 * mirror is `FileDetail` in `native/forge-sensor/include/agentforge/sensor/normalized_event.hpp`;
 * the fixture `fixtures/sensor/file-net/file-events.synthetic.v1.jsonl` is written byte for byte
 * by the native normalizer.
 *
 * A file event is metadata of one system call: the requested path after redaction, never file
 * content. A missing file event is not proof that no file access happened.
 */

import type { DecimalU64, SourceKind, WorkloadV1 } from "./process-event";

export const FILE_EVENT_SCHEMA_ID = "agentforge.sensor.file_event";
export const FILE_EVENT_SCHEMA_MAJOR = 1;
export const FILE_EVENT_SCHEMA_MINOR = 1;
export const FILE_EVENT_V1_SCHEMA_FILE = "schemas/sensor/file-event.v1.schema.json";

export const FILE_OPERATIONS = ["open", "unlink", "rename"] as const;
export type FileOperation = (typeof FILE_OPERATIONS)[number];

/** What the redaction policy did to a path an event carries. */
export const PATH_REDACTIONS = ["verbatim", "prefix_only", "redacted", "unavailable"] as const;
export type PathRedaction = (typeof PATH_REDACTIONS)[number];

export const PATH_RESOLUTION_UNRESOLVED = "unresolved_requested";
/** What replaces the part of a path that is not written. */
export const REDACTED_MARKER = "<redacted>";

export const OPEN_FLAG_ABIS = ["linux_generic", "linux_arm"] as const;
export type OpenFlagAbi = (typeof OPEN_FLAG_ABIS)[number];

/** Top-level fields of a 1.0 record, in schema order. Every field is required. */
export const FILE_EVENT_FIELDS = [
  "schema",
  "schema_version",
  "source_kind",
  "collector_id",
  "boot_id",
  "stream_epoch",
  "sequence",
  "monotonic_ns",
  "observed_time_utc",
  "process",
  "tid",
  "cgroup_id",
  "synthetic_workload_id",
  "workload",
  "config_version",
  "time_uncertainty_ns",
  "operation",
  "dirfd",
  "path",
  "path_truncated",
  "path_redaction",
  "path_resolution",
  "new_dirfd",
  "new_path",
  "new_path_truncated",
  "new_path_redaction",
  "flags",
  "mode",
  "result",
  "errno",
  "redaction_policy_version",
] as const;

/** The identity block the file and network contracts share (process contract 1.1 plus `tid`). */
export interface SensorEventIdentityV1 {
  schema_version: string;
  source_kind: SourceKind;
  collector_id: string;
  boot_id: string;
  stream_epoch: DecimalU64;
  sequence: DecimalU64;
  monotonic_ns: DecimalU64;
  observed_time_utc: string | null;
  process: { pid: number; start_time_ns: DecimalU64; uid: number; comm: string | null };
  tid: number;
  cgroup_id: DecimalU64 | null;
  synthetic_workload_id: string | null;
  workload: WorkloadV1;
  config_version: string | null;
  time_uncertainty_ns: DecimalU64 | null;
}

export type DirFdV1 = { kind: "cwd"; fd: null } | { kind: "descriptor"; fd: number };

export interface FileFlagsV1 {
  raw: DecimalU64;
  /** Set for open flags only; `null` for unlink and rename flags. */
  abi: OpenFlagAbi | null;
  names: string[];
}

export interface FileEventV1 extends SensorEventIdentityV1 {
  schema: typeof FILE_EVENT_SCHEMA_ID;
  operation: FileOperation;
  dirfd: DirFdV1;
  /** The requested path after redaction; `null` when unavailable. Not a resolved path. */
  path: string | null;
  path_truncated: boolean;
  path_redaction: PathRedaction;
  path_resolution: typeof PATH_RESOLUTION_UNRESOLVED;
  /** Rename only; `null` otherwise. */
  new_dirfd: DirFdV1 | null;
  new_path: string | null;
  new_path_truncated: boolean | null;
  new_path_redaction: PathRedaction | null;
  flags: FileFlagsV1 | null;
  mode: number | null;
  /** `ok` or the errno name. */
  result: string;
  errno: number | null;
  redaction_policy_version: string;
}
