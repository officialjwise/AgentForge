/**
 * Coverage report (Phase 1C): the `coverage` member of the capability report (1.1) and of the
 * health snapshot (1.2).
 *
 * Mirrors the `coverage` property of `schemas/sensor/capability-report.v1.schema.json` and
 * `schemas/sensor/health.v1.schema.json` (the two definitions are kept identical by a test). The
 * native mirror is `native/forge-sensor/include/agentforge/sensor/coverage_report.hpp`.
 *
 * An operation that is not listed as `attached` is not observed, and a missing event is never
 * proof that nothing happened.
 */

export const COVERAGE_STATUSES = [
  "attached",
  "failed",
  "unsupported",
  "not_applicable",
  "not_attempted",
] as const;
export type CoverageStatus = (typeof COVERAGE_STATUSES)[number];

export const FILE_OPEN_MODES = ["all", "write_intent_only"] as const;
export type FileOpenMode = (typeof FILE_OPEN_MODES)[number];

export const SENSOR_ARCHITECTURES = ["aarch64", "x86_64", "other"] as const;
export type SensorArchitecture = (typeof SENSOR_ARCHITECTURES)[number];

export const HOOK_GROUP_MODES = ["off", "optional", "required"] as const;
export type HookGroupMode = (typeof HOOK_GROUP_MODES)[number];

/** Stable identifiers of what a Phase 1C collector never observes, in the native order. */
export const NOT_OBSERVED = [
  "file_content",
  "file_read_write_data",
  "file_descriptor_operations",
  "mmap",
  "io_uring",
  "splice_sendfile_copy_file_range",
  "path_resolution",
  "other_path_syscalls",
  "compat_32bit_syscalls",
  "tcp_inbound_accept",
  "tcp_connect_errno",
  "udp",
  "unix_sockets",
  "raw_and_packet_sockets",
  "packet_payloads",
  "tls_content",
  "dns_names",
  "http_metadata",
] as const;

export interface OperationCoverageV1 {
  /** The event the operation produces, for example `file_open`. */
  operation: string;
  /** The system call or tracepoint it is observed through, for example `openat`. */
  via: string;
  status: CoverageStatus;
}

export interface CoverageReportV1 {
  architecture: SensorArchitecture;
  file_open_mode: FileOpenMode;
  operations: OperationCoverageV1[];
  not_observed: string[];
}
