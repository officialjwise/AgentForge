// What this API shows of an evidence envelope, taken from the envelope contract itself: the same
// names and the same values, so provenance, coverage and uncertainty arrive as they were recorded.
// Two members stay behind. Which tenant a record belongs to follows from the address, and the
// reference to a raw object has its own operation and its own permission.
import source from "@agentforge/contracts/schemas/evidence/envelope.v1.schema.json";
import { flag, named, record, type Schema } from "../../api/schema";
import type { Envelope } from "./store";
type Node = Readonly<Record<string, unknown>>;
const shared = source.$defs as Readonly<Record<string, unknown>>;
// The contract explains its members to those who write evidence and closes its objects against
// them. Readers get the shapes alone, and have to tolerate members added later.
function shape(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(shape);
  if (!node || typeof node !== "object") return node;
  const { description: _, additionalProperties, $ref, oneOf, ...rest } = node as Node;
  if (typeof $ref === "string") {
    const target = shared[$ref.replace("#/$defs/", "")];
    if (!target) throw Error("Unknown reference " + $ref);
    return shape(target);
  }
  if (oneOf) {
    const [value, none, ...more] = oneOf as Node[];
    if (none?.type !== "null" || more.length) throw Error("Not a nullable member");
    return { anyOf: [shape(value), { type: "null" }] };
  }
  if (additionalProperties !== undefined && additionalProperties !== false)
    throw Error("An open object");
  return Object.fromEntries(
    Object.entries(rest).map(([k, v]) => [
      k,
      k === "properties"
        ? Object.fromEntries(Object.entries(v as Node).map(([n, s]) => [n, shape(s)]))
        : shape(v),
    ]),
  );
}
const {
  tenant_id: _tenant,
  raw_object_ref: _raw,
  metadata: _metadata,
  ...rest
} = source.properties;
const members: Readonly<Record<string, Schema>> = {
  ...(Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, shape(v)])) as Record<
    string,
    Schema
  >),
  // The event itself, already redacted when it was recorded. Its type says which schema it has.
  metadata: { type: "object", additionalProperties: true },
  // Whether there is a raw object that getRawEvidence could point to.
  has_raw_object: flag,
};
const brief = [
  "evidence_id",
  "source_id",
  "source_type",
  "event_type",
  "stream_epoch",
  "source_sequence",
  "event_time_utc",
  "observed_time_utc",
  "ingest_time_utc",
  "time_uncertainty_ms",
  "time_uncertainty_reason",
  "clock_sync_state",
  "actor",
  "workload",
  "run_id",
  "payload_classification",
  "redaction_policy_version",
  "content_hash",
  "source_authenticity",
  "provenance_confidence",
  "coverage",
  "errors",
  "has_raw_object",
];
export const evidenceRecord = named("EvidenceRecord", record(members));
export const evidenceSummary = named(
  "EvidenceSummary",
  record(
    Object.fromEntries(
      brief.map((name) => {
        const member = members[name];
        if (!member) throw Error("The envelope has no " + name);
        return [name, member];
      }),
    ),
  ),
);
const reader = (names: readonly string[]) => (e: Envelope) => {
  const whole: Envelope = { ...e, has_raw_object: e.raw_object_ref !== null };
  return Object.fromEntries(names.map((name) => [name, whole[name]]));
};
export const full = reader(Object.keys(members));
export const summary = reader(brief);
export const eventType = shape(shared.event_type) as {
  readonly type: "string";
  readonly pattern: string;
  readonly maxLength: number;
};
export const sourceId = shape(shared.simple_id) as {
  readonly type: "string";
  readonly pattern: string;
};
