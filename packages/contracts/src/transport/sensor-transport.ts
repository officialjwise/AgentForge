/**
 * ForgeSensor transport protocol v1.0 (draft, Phase 1D, ADR-0023).
 *
 * Mirrors `schemas/transport/*.v1.schema.json`, which are the source of truth for each message;
 * the protocol itself (framing, session state machine, resume, deduplication, acknowledgement
 * semantics) is specified in `transport/sensor-transport-v1.md`. The native mirror is
 * `native/forge-sensor/transport/include/agentforge/sensor/transport/protocol_v1.hpp`; tests in
 * both languages read the same fixtures.
 *
 * No message carries a tenant: the receiver derives it from the authenticated certificate.
 */

import type { DecimalU64 } from "../sensor/process-event";

export const TRANSPORT_PROTOCOL_MAJOR = 1;
export const TRANSPORT_PROTOCOL_MINOR = 0;

/** Largest value of the frame length field, which counts payload bytes only (not the type byte). */
export const MAX_FRAME_LENGTH = 1_048_576;
/** Smallest max_frame_bytes a receiver may announce. */
export const MIN_FRAME_LENGTH_LIMIT = 16_384;
export const FRAME_HEADER_BYTES = 5;
export const DEFAULT_MAX_BATCH_EVENTS = 1000;
export const DEFAULT_MAX_BATCH_BYTES = 524_288;
export const MAX_LOSS_MARKERS_PER_BATCH = 1024;

/** Frame type byte of each message. */
export const MESSAGE_TYPE_BYTES = {
  hello: 0x01,
  hello_ack: 0x02,
  batch: 0x03,
  ack: 0x04,
  heartbeat: 0x05,
  error: 0x06,
} as const;
export type TransportMessageKind = keyof typeof MESSAGE_TYPE_BYTES;

/** Schema file of each message, relative to the package root. */
export const TRANSPORT_V1_SCHEMA_FILES: Readonly<Record<TransportMessageKind, string>> = {
  hello: "schemas/transport/hello.v1.schema.json",
  hello_ack: "schemas/transport/hello-ack.v1.schema.json",
  batch: "schemas/transport/batch.v1.schema.json",
  ack: "schemas/transport/ack.v1.schema.json",
  heartbeat: "schemas/transport/heartbeat.v1.schema.json",
  error: "schemas/transport/error.v1.schema.json",
};

/** Stages that can leave a hole in a batch's sequence range (after numbering). Distinct from the
 * lifecycle loss stages in sensor/lifecycle-event, which also count kernel and transport loss. */
export const BATCH_LOSS_STAGES = ["staging", "pipeline", "spool"] as const;
export type BatchLossStage = (typeof BATCH_LOSS_STAGES)[number];

export const ACK_STATUSES = ["accepted", "duplicate", "rejected"] as const;
export type AckStatus = (typeof ACK_STATUSES)[number];

/** Per-batch rejection reasons, in the native enum's order. */
export const ACK_REASONS = [
  "invalid_batch",
  "collector_mismatch",
  "sequence_overlap",
  "batch_too_large",
  "stream_limit_exceeded",
  "range_limit_exceeded",
  "storage_unavailable",
] as const;
export type AckReason = (typeof ACK_REASONS)[number];

/** Reasons after which the collector sends the batch again later; any other one quarantines it. */
export const RETRYABLE_ACK_REASONS: readonly AckReason[] = [
  "stream_limit_exceeded",
  "range_limit_exceeded",
  "storage_unavailable",
];

/** Session-ending error codes, in the native enum's order. */
export const PROTOCOL_ERROR_CODES = [
  "frame_empty",
  "frame_too_large",
  "unknown_message_type",
  "malformed_message",
  "unexpected_message",
  "unsupported_version",
  "unknown_collector",
  "collector_id_mismatch",
  "batch_too_large",
  "heartbeat_timeout",
  "server_busy",
  "shutting_down",
  "internal_error",
] as const;
export type ProtocolErrorCode = (typeof PROTOCOL_ERROR_CODES)[number];

export interface HelloV1 {
  message: "hello";
  protocol_version: string;
  collector_id: string;
  config_version: string | null;
  /** `sha256:<64 lowercase hex>` of the collector executable; self-reported, not attestation. */
  binary_digest: string | null;
  boot_id: string;
  stream_epoch: DecimalU64;
  /** 128 random bits per collector run, 32 lowercase hex; part of the stream identity (DC-SEN-034). */
  stream_nonce: string;
}

export interface ServerLimitsV1 {
  max_frame_bytes: number;
  max_batch_events: number;
  max_batch_bytes: number;
  heartbeat_interval_ms: number;
}

export interface HelloAckV1 {
  message: "hello_ack";
  protocol_version: string;
  session_id: string;
  limits: ServerLimitsV1;
  highest_contiguous_sequence: DecimalU64 | null;
}

export interface BatchLossMarkerV1 {
  from_sequence: DecimalU64;
  to_sequence: DecimalU64;
  stage: BatchLossStage;
  reason: string;
}

/** A sensor record of its own contract; the transport reads only its sequence. */
export interface BatchEventV1 {
  sequence: DecimalU64;
  [field: string]: unknown;
}

export interface BatchV1 {
  message: "batch";
  batch_id: string;
  collector_id: string;
  boot_id: string;
  stream_epoch: DecimalU64;
  /** The stream's nonce, as in HELLO. */
  stream_nonce: string;
  first_sequence: DecimalU64;
  last_sequence: DecimalU64;
  count: number;
  created_monotonic_ns: DecimalU64;
  events: BatchEventV1[];
  loss_markers: BatchLossMarkerV1[];
}

export interface AckV1 {
  message: "ack";
  batch_id: string;
  status: AckStatus;
  durable: boolean;
  highest_contiguous_sequence: DecimalU64 | null;
  /** Set exactly when status is `rejected`. */
  reason: AckReason | null;
}

export interface HeartbeatV1 {
  message: "heartbeat";
  monotonic_ns: DecimalU64;
}

export interface ErrorV1 {
  message: "error";
  code: ProtocolErrorCode;
  detail: string;
}

export type TransportMessageV1 = HelloV1 | HelloAckV1 | BatchV1 | AckV1 | HeartbeatV1 | ErrorV1;
