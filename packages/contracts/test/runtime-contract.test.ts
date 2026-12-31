import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import { type JsonObject, canonicalize, taggedHash } from "./support/evidence-access";

// The contracts of ForgeRuntime (Phase 4A). Go writes and reads them in services/sandbox-manager;
// this file checks them with other code.

const at = (path: string) => fileURLToPath(new URL("../" + path, import.meta.url));
const read = <T>(path: string) => JSON.parse(readFileSync(at(path), "utf8")) as T;

interface Vectors {
  readonly tag: string;
  readonly valid: readonly {
    readonly name: string;
    readonly projection: JsonObject;
    readonly canonical: string;
    readonly spec_hash: string;
  }[];
}

describe("spec_hash", () => {
  const { tag, valid } = read<Vectors>("fixtures/runtime/run-spec/vectors.v1.json");
  it.each(valid)("$name", ({ projection, canonical, spec_hash }) => {
    expect(canonicalize(projection)).toBe(canonical);
    expect(taggedHash(tag, canonical)).toBe(spec_hash);
  });
});

// The samples are written by Go from the types that it publishes (internal/events, internal/domain).
interface Sample {
  readonly event_type: string;
  readonly schema_version: string;
  readonly aggregate_sequence: string;
  readonly data_classification: string;
  readonly subject: { readonly type: string };
  readonly data: Record<string, unknown>;
}
const { envelopes, run_event, capability_reports } = read<{
  envelopes: Sample[];
  run_event: Record<string, unknown>;
  capability_reports: Record<string, unknown>[];
}>("fixtures/runtime/events/samples.v1.json");

const ajv = new Ajv2020({ strict: false, validateFormats: false });
const folder = "runtime/events/";
const types = readdirSync(at(folder)).map((f) => f.replace(".v1.schema.json", ""));
for (const t of types)
  ajv.addSchema(
    read<object>(folder + t + ".v1.schema.json"),
    "runtime/events/" + t + ".v1.schema.json",
  );
const data = (type: string) => ajv.getSchema(folder + type + ".v1.schema.json")!;

describe("events", () => {
  const envelope = ajv.compile(read<object>("events/envelope.v2.schema.json"));
  it("has a sample of every type", () => {
    expect([...new Set(envelopes.map((e) => e.event_type))].sort()).toEqual([...types].sort());
  });
  it.each(envelopes)("$event_type", (e) => {
    expect(envelope(e), ajv.errorsText(envelope.errors)).toBe(true);
    const check = data(e.event_type);
    expect(check(e.data), ajv.errorsText(check.errors)).toBe(true);
    // Every field is always there, and nothing else is. A field that a minor version added is
    // optional in the schema, since events of the version before do not have it.
    for (const name of Object.keys(e.data)) {
      const { [name]: _, ...rest } = e.data;
      expect(check(rest), name).toBe(["recovered", "program"].includes(name));
    }
    expect(check({ ...e.data, output: "text" })).toBe(false);
    const c3 = [
      "workspace.file.changed",
      "run.process.started",
      "run.output.recorded",
      "run.artifact.created",
    ];
    expect(e.data_classification).toBe(c3.includes(e.event_type) ? "c3" : "c2");
  });
  it("refuses an exit with a code and a signal", () => {
    const { data: d } = envelopes.find((e) => e.event_type === "run.process.exited")!;
    const exit = d.exit as object;
    const check = data("run.process.exited");
    expect(check({ ...d, exit: { ...exit, exit_code: 0, signal: "SIGKILL" } })).toBe(false);
    expect(check({ ...d, exit: { ...exit, exit_code: null, signal: null } })).toBe(false);
  });
  it("accepts exits and starts of the versions before", () => {
    for (const [type, change] of [
      [
        "run.process.exited",
        (d: Record<string, unknown>) => delete (d.exit as Record<string, unknown>).details,
      ],
      ["run.process.exited", (d: Record<string, unknown>) => delete d.recovered],
      ["run.process.started", (d: Record<string, unknown>) => delete d.program],
    ] as const) {
      const old = structuredClone(envelopes.find((e) => e.event_type === type)!.data);
      expect(change(old)).toBe(true);
      const check = data(type);
      expect(check(old), ajv.errorsText(check.errors)).toBe(true);
    }
  });
  it("describes the events of a run's stream", () => {
    const check = ajv.compile({
      ...read<object>("runtime/run-event.v1.schema.json"),
      $id: "runtime/run-event",
    });
    expect(check(run_event), ajv.errorsText(check.errors)).toBe(true);
    expect(check({ ...run_event, seq: 0 })).toBe(false);
    expect(check({ ...run_event, payload: {} })).toBe(false);
  });
});

describe("capability report", () => {
  const check = ajv.compile(read<object>("runtime/capability-report.v1.schema.json"));
  it.each(capability_reports)("$guarantee_statement", (r) => {
    expect(check(r), ajv.errorsText(check.errors)).toBe(true);
    expect(check({ ...r, isolation_level: "container" })).toBe(false);
  });
  it("cannot enforce what is not available", () => {
    const [r] = capability_reports;
    const c = { key: "limit.pids", status: "unsupported", enforcement: "enforced" };
    const rest = { verified_at: null, evidence_ref: "", note: "" };
    expect(check({ ...r, capabilities: [{ ...c, ...rest }] })).toBe(false);
    expect(check({ ...r, capabilities: [{ ...c, ...rest, enforcement: "none" }] })).toBe(true);
  });
});

// They move into the shared registry when its owning session takes them over.
it("defines no shared error code again", () => {
  const shared = read<object>("errors/error-codes.v1.json");
  for (const code of Object.keys(read<object>("runtime/error-codes.v1.json")))
    expect(shared).not.toHaveProperty([code]);
});
