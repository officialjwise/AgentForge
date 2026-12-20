/**
 * Sensor network event contract v1.1 (draft, Phase 1C; optional workload attribution details in
 * Phase 1D).
 *
 * Mirrors `schemas/sensor/network-event.v1.schema.json`, which is the source of truth. The native
 * mirror is `NetworkDetail` in
 * `native/forge-sensor/include/agentforge/sensor/normalized_event.hpp`; the fixture
 * `fixtures/sensor/file-net/network-events.synthetic.v1.jsonl` is written byte for byte by the
 * native normalizer.
 *
 * A network event is metadata of one TCP state transition: addresses, ports and states, never
 * packet data. A missing network event is not proof that no traffic happened.
 */

import type { SensorEventIdentityV1 } from "./file-event";
import type { DecimalU64 } from "./process-event";

export const NETWORK_EVENT_SCHEMA_ID = "agentforge.sensor.network_event";
export const NETWORK_EVENT_SCHEMA_MAJOR = 1;
export const NETWORK_EVENT_SCHEMA_MINOR = 1;
export const NETWORK_EVENT_V1_SCHEMA_FILE = "schemas/sensor/network-event.v1.schema.json";

/** Operations a Phase 1C collector emits. */
export const NETWORK_OPERATIONS = ["tcp_connect", "tcp_established", "tcp_close"] as const;
/** Operations the schema reserves; no Phase 1C collector emits them. */
export const NETWORK_OPERATIONS_RESERVED = ["tcp_accept", "udp_connect"] as const;
export type NetworkOperation = (typeof NETWORK_OPERATIONS)[number];

export const NETWORK_FAMILIES = ["ipv4", "ipv6"] as const;
export type NetworkFamily = (typeof NETWORK_FAMILIES)[number];

/** TCP states as the kernel numbers them, from 1 (`established`) to 13 (`bound_inactive`). */
export const TCP_STATES = [
  "established",
  "syn_sent",
  "syn_recv",
  "fin_wait1",
  "fin_wait2",
  "time_wait",
  "close",
  "close_wait",
  "last_ack",
  "listen",
  "closing",
  "new_syn_recv",
  "bound_inactive",
] as const;
export type TcpState = (typeof TCP_STATES)[number];

export const ADDRESS_SCOPES = ["loopback", "private", "link_local", "public", "unknown"] as const;
export type AddressScope = (typeof ADDRESS_SCOPES)[number];

export const NETWORK_ATTRIBUTIONS = ["process_context", "socket_map"] as const;
export type NetworkAttribution = (typeof NETWORK_ATTRIBUTIONS)[number];

/** Top-level fields of a 1.0 record that follow the shared identity block, in schema order. */
export const NETWORK_EVENT_OWN_FIELDS = [
  "operation",
  "family",
  "protocol",
  "direction",
  "src_addr",
  "src_port",
  "dst_addr",
  "dst_port",
  "old_state",
  "new_state",
  "addr_scope",
  "attribution",
  "socket_cookie",
] as const;

export interface NetworkEventV1 extends SensorEventIdentityV1 {
  schema: typeof NETWORK_EVENT_SCHEMA_ID;
  operation: NetworkOperation;
  family: NetworkFamily;
  protocol: "tcp";
  direction: "outbound";
  src_addr: string | null;
  /** `null` when not assigned yet, as at `tcp_connect`. */
  src_port: number | null;
  dst_addr: string | null;
  dst_port: number | null;
  old_state: TcpState;
  new_state: TcpState;
  /** Scope of `dst_addr`. */
  addr_scope: AddressScope;
  attribution: NetworkAttribution;
  socket_cookie: DecimalU64 | null;
}
