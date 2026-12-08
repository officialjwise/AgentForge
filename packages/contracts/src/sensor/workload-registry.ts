/**
 * Sensor workload registry contract v1.0 (draft, Phase 1D).
 *
 * Mirrors `schemas/sensor/workload-registry.v1.schema.json`, which is the source of truth. The
 * native mirror is `WorkloadMapping` in
 * `native/forge-sensor/include/agentforge/sensor/workload_resolver.hpp`; the sensor
 * configuration 1.2 carries the same entries in its `workloads` array.
 *
 * Attribution identifies a workload for evidence. It is never authorization.
 */

import type { WorkloadClass } from "./process-event";

export const WORKLOAD_REGISTRY_SCHEMA_ID = "agentforge.sensor.workload_registry";
export const WORKLOAD_REGISTRY_SCHEMA_MAJOR = 1;
export const WORKLOAD_REGISTRY_SCHEMA_MINOR = 0;
export const WORKLOAD_REGISTRY_V1_SCHEMA_FILE = "schemas/sensor/workload-registry.v1.schema.json";

export const MAX_WORKLOAD_REGISTRY_ENTRIES = 1024;
export const MAX_CGROUP_PATH_BYTES = 1024;

/** One registered workload: `cgroup_id`, `cgroup_path` or both. */
export interface WorkloadRegistryEntryV1 {
  /** Canonical decimal cgroup v2 ID; 0 is not valid. */
  cgroup_id?: string;
  /** cgroup v2 path relative to the cgroup root, starting with `/`. */
  cgroup_path?: string;
  workload_id: string;
  synthetic: boolean;
  /** `synthetic_test` if and only if `synthetic` is true. */
  workload_class?: WorkloadClass;
  workspace_id?: string;
  run_id?: string;
}

export interface WorkloadRegistryV1 {
  schema: typeof WORKLOAD_REGISTRY_SCHEMA_ID;
  schema_version: string;
  workloads: WorkloadRegistryEntryV1[];
}
