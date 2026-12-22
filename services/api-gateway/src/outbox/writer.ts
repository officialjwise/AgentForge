import Ajv, { type ValidateFunction } from "ajv/dist/2020";
import formats from "ajv-formats";
import envelope from "@agentforge/contracts/events/envelope.v1.schema.json";
import envelope2 from "@agentforge/contracts/events/envelope.v2.schema.json";
import created from "@agentforge/contracts/events/tenant.created.v1.schema.json";
import type { PoolClient } from "pg";
import { external, internal, uuid } from "../common/ids";
import type { Context } from "../common/correlation/context";
import { events, type EventType } from "./events";
const ajv = formats(new Ajv());
const instance_id = uuid();
const producer = { service: "api-gateway", version: "0.1.0", instance_id };
export function eventFor(id: string, ctx: Context) {
  const tenant_id = external("tnt", id);
  return {
    event_id: external("evt"),
    event_type: "tenant.created",
    schema_version: "1.0",
    tenant_id,
    occurred_at: new Date().toISOString(),
    producer,
    subject: { type: "tenant", id: tenant_id },
    aggregate_sequence: "1",
    correlation_id: ctx.request_id,
    causation_id: ctx.request_id,
    trace_context: { traceparent: ctx.traceparent, tracestate: null },
    data_classification: "c2",
    data: { tenant_id },
  };
}
export type TenantCreated = ReturnType<typeof eventFor>;
export interface ControlEvent {
  readonly envelope_version: "2.0";
  readonly event_id: string;
  readonly event_type: EventType;
  readonly schema_version: string;
  readonly tenant_id: string | null;
  readonly occurred_at: string;
  readonly producer: typeof producer;
  readonly subject: { readonly type: string; readonly id: string };
  readonly aggregate_sequence: string;
  readonly correlation_id: string;
  readonly causation_id: string;
  readonly trace_context: { readonly traceparent: string; readonly tracestate: string | null };
  readonly data_classification: string;
  readonly data: Readonly<Record<string, unknown>>;
}
export type DomainEvent = TenantCreated | ControlEvent;
export type Published<E extends DomainEvent = DomainEvent> = E & { published_at: string };
// Producers reject anything the schema does not name. Consumers ignore members added in a later
// minor version.
function tolerant<T extends object>(schema: T) {
  return JSON.parse(
    JSON.stringify(schema, (key, value) => (key === "additionalProperties" ? true : value)),
  ) as T;
}
const writing = {
  envelope: ajv.compile(envelope),
  envelope2: ajv.compile(envelope2),
  created: ajv.compile(created),
};
const reading = {
  envelope: ajv.compile({
    ...tolerant(envelope),
    properties: {
      ...tolerant(envelope.properties),
      schema_version: { type: "string", pattern: "^1[.][0-9]+$" },
    },
  }),
  envelope2: ajv.compile({
    ...tolerant(envelope2),
    properties: {
      ...tolerant(envelope2.properties),
      envelope_version: { type: "string", pattern: "^2[.][0-9]+$" },
    },
  }),
  created: ajv.compile(tolerant(created)),
};
const data = new Map<string, ValidateFunction>();
function dataOf(type: string, tolerantly: boolean) {
  const known = Object.hasOwn(events, type) && events[type as EventType];
  if (!known) return;
  const key = type + "/" + tolerantly;
  let v = data.get(key);
  if (!v) data.set(key, (v = ajv.compile(tolerantly ? tolerant(known.data) : known.data)));
  return v;
}
function valid(e: Published, tolerantly: boolean) {
  const schemas = tolerantly ? reading : writing;
  if ("envelope_version" in e) {
    const type = events[e.event_type];
    return (
      schemas.envelope2(e) &&
      type?.subject === e.subject.type &&
      dataOf(e.event_type, tolerantly)?.(e.data) === true &&
      !!internal("evt", e.event_id) &&
      (e.tenant_id === null || !!internal("tnt", e.tenant_id))
    );
  }
  return (
    schemas.envelope(e) &&
    schemas.created(e.data) &&
    e.data.tenant_id === e.tenant_id &&
    e.subject.id === e.tenant_id &&
    e.event_type === "tenant.created" &&
    !!internal("evt", e.event_id) &&
    !!internal("tnt", e.tenant_id) &&
    e.aggregate_sequence === "1"
  );
}
export function validate(e: Published, tolerantly = false) {
  if (!valid(e, tolerantly)) throw Error("Invalid domain event");
}
async function store(tx: PoolClient, tenant: string | null, e: DomainEvent) {
  validate({ ...e, published_at: e.occurred_at });
  await tx.query("INSERT INTO control.outbox_events(id,tenant_id,event) VALUES($1,$2,$3)", [
    internal("evt", e.event_id),
    tenant,
    e,
  ]);
}
export const enqueue = (tx: PoolClient, id: string, ctx: Context) =>
  store(tx, id, eventFor(id, ctx));
// Written in the caller's transaction, so an event exists exactly when its change does.
export async function emit(
  tx: PoolClient,
  tenant: string | null,
  ctx: Context,
  type: EventType,
  subject: string,
  payload: Record<string, unknown>,
) {
  const { rows } = await tx.query<{ last: string }>(
    `INSERT INTO control.event_sequences(subject,tenant_id,last) VALUES($1,$2,1)
 ON CONFLICT (subject) DO UPDATE SET last=event_sequences.last+1 RETURNING last`,
    [subject, tenant],
  );
  await store(tx, tenant, {
    envelope_version: "2.0",
    event_id: external("evt"),
    event_type: type,
    schema_version: "1.0",
    tenant_id: tenant && external("tnt", tenant),
    occurred_at: new Date().toISOString(),
    producer,
    subject: { type: events[type].subject, id: subject },
    aggregate_sequence: rows[0]!.last,
    correlation_id: ctx.request_id,
    causation_id: ctx.request_id,
    trace_context: { traceparent: ctx.traceparent, tracestate: null },
    data_classification: "c2",
    data: payload,
  });
}
