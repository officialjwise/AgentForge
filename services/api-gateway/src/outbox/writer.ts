import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import envelope from "@agentforge/contracts/events/envelope.v1.schema.json";
import created from "@agentforge/contracts/events/tenant.created.v1.schema.json";
import type { PoolClient } from "pg";
import { external, internal, uuid } from "../common/ids";
import type { Context } from "../common/correlation/context";
const ajv = formats(new Ajv());
const validEnvelope = ajv.compile(envelope),
  validData = ajv.compile(created);
const instance_id = uuid();
export function eventFor(id: string, ctx: Context) {
  const tenant_id = external("tnt", id);
  return {
    event_id: external("evt"),
    event_type: "tenant.created",
    schema_version: "1.0",
    tenant_id,
    occurred_at: new Date().toISOString(),
    producer: { service: "api-gateway", version: "0.1.0", instance_id },
    subject: { type: "tenant", id: tenant_id },
    aggregate_sequence: "1",
    correlation_id: ctx.request_id,
    causation_id: ctx.request_id,
    trace_context: { traceparent: ctx.traceparent, tracestate: null },
    data_classification: "c2",
    data: { tenant_id },
  };
}
export type DomainEvent = ReturnType<typeof eventFor>;
export type Published = DomainEvent & { published_at: string };
// Consume only known members of additive v1 events. Producers still reject extra fields.
function tolerant<T extends object>(schema: T) {
  return JSON.parse(
    JSON.stringify(schema, (key, value) => (key === "additionalProperties" ? true : value)),
  ) as T;
}
const readEnvelope = ajv.compile({
  ...tolerant(envelope),
  properties: {
    ...tolerant(envelope.properties),
    schema_version: { type: "string", pattern: "^1[.][0-9]+$" },
  },
});
const readData = ajv.compile(tolerant(created));
export function validate(e: Published, reading = false) {
  if (
    !(reading ? readEnvelope : validEnvelope)(e) ||
    !(reading ? readData : validData)(e.data) ||
    e.data.tenant_id !== e.tenant_id ||
    e.subject.id !== e.tenant_id ||
    e.event_type !== "tenant.created" ||
    !internal("evt", e.event_id) ||
    !internal("tnt", e.tenant_id) ||
    e.aggregate_sequence !== "1"
  )
    throw Error("Invalid domain event");
}
export async function enqueue(tx: PoolClient, id: string, ctx: Context) {
  const e = eventFor(id, ctx);
  validate({ ...e, published_at: e.occurred_at });
  await tx.query("INSERT INTO control.outbox_events(id,tenant_id,event) VALUES($1,$2,$3)", [
    internal("evt", e.event_id),
    id,
    e,
  ]);
}
