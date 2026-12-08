/**
 * Sensor capability report contract v1.1 (draft; 1.0 Phase 1B, 1.1 Phase 1C).
 *
 * Mirrors `schemas/sensor/capability-report.v1.schema.json`, which is the source of truth. The
 * writer is `native/forge-sensor/linux/tools/forge_sensor_smoke.cpp`. A report is an observation
 * of one host at one start, never a support guarantee.
 */

import type { CoverageReportV1, HookGroupMode } from "./coverage";
import type { HookReportV1 } from "./health";
import type { SourceKind } from "./process-event";

export const CAPABILITY_REPORT_SCHEMA_ID = "agentforge.sensor.capability_report";
export const CAPABILITY_REPORT_SCHEMA_MAJOR = 1;
/** 1.1 (Phase 1C) adds `coverage`, `hook_groups` and `redaction_policy_version`. */
export const CAPABILITY_REPORT_SCHEMA_MINOR = 1;
/** Fields added in 1.1: optional in the schema, always sent by 1.1 writers. */
export const CAPABILITY_REPORT_V1_1_FIELDS = [
  "coverage",
  "hook_groups",
  "redaction_policy_version",
] as const;
export const CAPABILITY_REPORT_V1_SCHEMA_FILE = "schemas/sensor/capability-report.v1.schema.json";

export interface CapabilitySetsV1 {
  uid: number;
  euid: number;
  /** Capability names (`cap_bpf`, ...) in bit order. */
  effective: string[];
  permitted: string[];
  inheritable: string[];
  ambient: string[];
  bounding_has_sys_admin: boolean;
}

export interface CapabilityReportV1 {
  schema: typeof CAPABILITY_REPORT_SCHEMA_ID;
  schema_version: string;
  collector_id: string;
  generated_by: string;
  host_confirmed: boolean;
  kernel_release: string;
  architecture: string;
  boot_id: string;
  btf_present: boolean;
  source_kind: SourceKind;
  hooks: HookReportV1[];
  map_types: string[];
  ring_buffer_bytes: number;
  cgroup_allowlist_size: number;
  capabilities: CapabilitySetsV1;
  libbpf_version: string;
  skeleton_bpftool_version: string;
  start: "ok" | "failed";
  start_error: string | null;
  /** 1.1; `null` when the start failed before the hooks were tried. */
  coverage?: CoverageReportV1 | null;
  /** 1.1: how each optional hook group was configured for this start. */
  hook_groups?: { file: HookGroupMode; network: HookGroupMode };
  /** 1.1; `null` when the file group is off. */
  redaction_policy_version?: string | null;
}
