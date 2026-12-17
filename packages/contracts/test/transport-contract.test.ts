import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  ACK_REASONS,
  ACK_STATUSES,
  BATCH_LOSS_STAGES,
  MAX_FRAME_LENGTH,
  MAX_LOSS_MARKERS_PER_BATCH,
  MESSAGE_TYPE_BYTES,
  MIN_FRAME_LENGTH_LIMIT,
  PROTOCOL_ERROR_CODES,
  RETRYABLE_ACK_REASONS,
  TRANSPORT_PROTOCOL_MAJOR,
  TRANSPORT_PROTOCOL_MINOR,
  TRANSPORT_V1_SCHEMA_FILES,
  type TransportMessageKind,
} from "../src/index";

// Sensor transport protocol v1 contract (Phase 1D). The native reader
// (native/forge-sensor/transport/src/protocol_v1.cpp) reads the same fixture files in
// native/forge-sensor/transport/tests/contract_fixtures_test.cpp:
//   valid/        both accept (and the native encoder reproduces the exact bytes);
//   invalid/      both reject;
//   reader-only/  the schema accepts, the native reader rejects: rules a JSON Schema cannot
//                 express (count, ranges, ordering, duplicate keys, the 2^64 - 1 bound).

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "transport");
const KINDS = Object.keys(MESSAGE_TYPE_BYTES) as TransportMessageKind[];

type Schema = {
  $id: string;
  required: string[];
  properties: Record<string, Record<string, unknown>>;
};

function schemaOf(kind: TransportMessageKind): Schema {
  return JSON.parse(
    readFileSync(join(contractsDir, TRANSPORT_V1_SCHEMA_FILES[kind]), "utf8"),
  ) as Schema;
}

function compile(kind: TransportMessageKind): ValidateFunction {
  return new Ajv2020({ allErrors: true, strict: true }).compile(schemaOf(kind));
}

// The message kind comes from the file name: <message>[-<case>].json.
function kindOf(name: string): TransportMessageKind {
  if (name.startsWith("hello-ack")) return "hello_ack";
  for (const kind of ["hello", "batch", "ack", "heartbeat", "error"] as const) {
    if (name.startsWith(kind)) return kind;
  }
  throw new Error(`No message kind in fixture name ${name}`);
}

function fixtures(folder: string): string[] {
  return readdirSync(join(fixturesDir, folder))
    .filter((name) => name.endsWith(".json"))
    .sort();
}

function read(folder: string, name: string): unknown {
  return JSON.parse(readFileSync(join(fixturesDir, folder, name), "utf8")) as unknown;
}

describe("transport schemas v1", () => {
  it("cover every message, each repeating its own kind", () => {
    expect(KINDS).toEqual(["hello", "hello_ack", "batch", "ack", "heartbeat", "error"]);
    expect(Object.values(MESSAGE_TYPE_BYTES)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const kind of KINDS) {
      const schema = schemaOf(kind);
      expect(schema.properties["message"]?.["const"]).toBe(kind);
      expect(schema.$id).toBe(
        `urn:agentforge:contracts:transport:${kind.replace("_", "-")}:v${TRANSPORT_PROTOCOL_MAJOR}`,
      );
      expect(schema.required).toEqual(Object.keys(schema.properties));
      compile(kind);
    }
  });

  it("carry no tenant anywhere", () => {
    for (const kind of KINDS) {
      expect(JSON.stringify(schemaOf(kind).properties)).not.toMatch(/tenant/);
    }
  });

  it("match the TypeScript constants", () => {
    const hello = schemaOf("hello");
    expect(new RegExp(String(hello.properties["protocol_version"]?.["pattern"])).test("1.0")).toBe(
      true,
    );
    expect(`${TRANSPORT_PROTOCOL_MAJOR}.${TRANSPORT_PROTOCOL_MINOR}`).toBe("1.0");
    const limits = schemaOf("hello_ack").properties["limits"] as {
      properties: Record<string, { minimum: number; maximum: number }>;
    };
    expect(limits.properties["max_frame_bytes"]?.minimum).toBe(MIN_FRAME_LENGTH_LIMIT);
    expect(limits.properties["max_frame_bytes"]?.maximum).toBe(MAX_FRAME_LENGTH);
    const batch = schemaOf("batch").properties;
    const markers = batch["loss_markers"] as {
      maxItems: number;
      items: { properties: Record<string, Record<string, unknown>> };
    };
    expect(markers.maxItems).toBe(MAX_LOSS_MARKERS_PER_BATCH);
    expect(markers.items.properties["stage"]?.["enum"]).toEqual([...BATCH_LOSS_STAGES]);
    const ack = schemaOf("ack").properties;
    expect(ack["status"]?.["enum"]).toEqual([...ACK_STATUSES]);
    expect(ack["reason"]?.["enum"]).toEqual([...ACK_REASONS, null]);
    expect(schemaOf("error").properties["code"]?.["enum"]).toEqual([...PROTOCOL_ERROR_CODES]);
    for (const reason of RETRYABLE_ACK_REASONS) expect(ACK_REASONS).toContain(reason);
  });

  it("encode 64-bit values as decimal strings", () => {
    for (const kind of KINDS) {
      const text = JSON.stringify(schemaOf(kind));
      expect(text).not.toMatch(/"type":"number"/);
    }
    const validate = compile("heartbeat");
    expect(validate({ message: "heartbeat", monotonic_ns: 3 })).toBe(false);
    expect(validate({ message: "heartbeat", monotonic_ns: "18446744073709551615" })).toBe(true);
  });
});

describe("transport fixtures", () => {
  it("accepts every file under valid/", () => {
    const names = fixtures("valid");
    expect(names.length).toBe(11);
    expect(new Set(names.map(kindOf))).toEqual(new Set(KINDS));
    for (const name of names) {
      const validate = compile(kindOf(name));
      expect(validate(read("valid", name)), `${name}: ${JSON.stringify(validate.errors)}`).toBe(
        true,
      );
    }
  });

  it("rejects every file under invalid/", () => {
    const names = fixtures("invalid");
    expect(names.length).toBe(28);
    for (const name of names) {
      expect(compile(kindOf(name))(read("invalid", name)), name).toBe(false);
    }
  });

  it("accepts the reader-only files: the native reader is stricter than the schema", () => {
    const names = fixtures("reader-only");
    expect(names.length).toBe(11);
    for (const name of names) {
      const validate = compile(kindOf(name));
      expect(
        validate(read("reader-only", name)),
        `${name}: ${JSON.stringify(validate.errors)}`,
      ).toBe(true);
    }
  });

  it("keeps a rejected ACK non-durable and its reason exactly when rejected", () => {
    const validate = compile("ack");
    const base = read("valid", "ack-rejected.json") as Record<string, unknown>;
    expect(validate(base)).toBe(true);
    expect(validate({ ...base, durable: true })).toBe(false);
    expect(validate({ ...base, reason: null })).toBe(false);
    expect(validate({ ...base, status: "accepted" })).toBe(false);
    expect(validate({ ...base, status: "duplicate", reason: null, durable: true })).toBe(true);
  });
});
