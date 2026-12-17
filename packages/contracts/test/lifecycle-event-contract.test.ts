import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  HOOK_STATUSES,
  LIFECYCLE_EVENT_SCHEMA_ID,
  LIFECYCLE_EVENT_SCHEMA_MAJOR,
  LIFECYCLE_EVENT_SCHEMA_MINOR,
  LIFECYCLE_EVENT_V1_SCHEMA_FILE,
  LIFECYCLE_MEMBERS_BY_TYPE,
  LIFECYCLE_TYPES,
  LOSS_STAGES,
  SOURCE_KINDS,
  lifecycleEventProblems,
  type LifecycleEventV1,
} from "../src/index";

// Lifecycle event contract (Phase 1D). The valid fixture is written byte for byte by the native
// lifecycle_json_line (native/forge-sensor/tests/unit/lifecycle_test.cpp), one record per type.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "sensor", "lifecycle");
const fixturePath = join(fixturesDir, "lifecycle-events.synthetic.v1.jsonl");

type Schema = Record<string, unknown> & {
  required: string[];
  properties: Record<string, Record<string, unknown>>;
};
const schema = JSON.parse(
  readFileSync(join(contractsDir, LIFECYCLE_EVENT_V1_SCHEMA_FILE), "utf8"),
) as Schema;
const compile = () =>
  new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true }).compile(schema);
const records = () =>
  readFileSync(fixturePath, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as LifecycleEventV1);

function at(value: unknown, ...path: string[]): Record<string, unknown> {
  let node: unknown = value;
  for (const key of path) node = (node as Record<string, unknown> | undefined)?.[key];
  return node as Record<string, unknown>;
}

describe("sensor lifecycle event v1 schema", () => {
  it("compiles in strict JSON Schema draft 2020-12 mode", () => {
    expect(() => compile()).not.toThrow();
  });

  it("matches the TypeScript constants", () => {
    expect(schema.properties["schema"]?.["const"]).toBe(LIFECYCLE_EVENT_SCHEMA_ID);
    expect(
      new RegExp(String(schema.properties["schema_version"]?.["pattern"])).test(
        `${LIFECYCLE_EVENT_SCHEMA_MAJOR}.${LIFECYCLE_EVENT_SCHEMA_MINOR}`,
      ),
    ).toBe(true);
    expect(schema.properties["lifecycle_type"]?.["enum"]).toEqual([...LIFECYCLE_TYPES]);
    expect(schema.properties["source_kind"]?.["enum"]).toEqual([...SOURCE_KINDS]);
    expect(at(schema, "properties", "loss_marker", "properties", "stage")["enum"]).toEqual([
      ...LOSS_STAGES,
    ]);
    expect(at(schema, "properties", "hook_change", "properties", "status")["enum"]).toEqual([
      ...HOOK_STATUSES,
    ]);
    expect(at(schema, "properties", "hooks", "items", "properties", "status")["enum"]).toEqual([
      ...HOOK_STATUSES,
    ]);
  });

  it("requires every member, so that members that do not apply are explicit nulls", () => {
    expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
  });

  it("states in allOf the members each type requires", () => {
    const allOf = schema["allOf"] as {
      if: { properties: { lifecycle_type: { const: string } } };
      then: { properties: Record<string, unknown> };
    }[];
    const fromSchema = Object.fromEntries(
      allOf.map((rule) => [
        rule.if.properties.lifecycle_type.const,
        Object.keys(rule.then.properties).sort(),
      ]),
    );
    const fromTs = Object.fromEntries(
      Object.entries(LIFECYCLE_MEMBERS_BY_TYPE).map(([type, members]) => [
        type,
        [...members].sort(),
      ]),
    );
    expect(fromSchema).toEqual(fromTs);
  });
});

describe("lifecycle fixture", () => {
  it("is one valid record per type, in one stream with consecutive sequence numbers", () => {
    const text = readFileSync(fixturePath, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    const validate = compile();
    const all = records();
    expect(all.map((record) => record.lifecycle_type).sort()).toEqual([...LIFECYCLE_TYPES].sort());
    all.forEach((record, index) => {
      expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
      expect(lifecycleEventProblems(record)).toEqual([]);
      expect(record.source_kind).toBe("synthetic_fixture");
      expect(record.sequence).toBe(String(index + 1));
      expect(record.stream_epoch).toBe(all[0]?.stream_epoch);
      expect(record.boot_id).toBe(all[0]?.boot_id);
    });
  });

  it("writes null for every member that does not apply to the type", () => {
    const optional = ["build", "hooks", "hook_change", "loss_marker", "loss", "uptime_ns"] as const;
    for (const record of records()) {
      const applies: readonly string[] = LIFECYCLE_MEMBERS_BY_TYPE[record.lifecycle_type];
      for (const member of optional) {
        if (!applies.includes(member)) expect(record[member], member).toBeNull();
      }
    }
  });

  it("carries no workload identity", () => {
    for (const record of records()) {
      for (const member of ["process", "parent", "cgroup_id", "workload", "path", "remote"]) {
        expect(member in record, member).toBe(false);
      }
    }
  });
});

describe("invalid lifecycle fixtures", () => {
  it("rejects every invalid fixture", () => {
    const validate = compile();
    const names = readdirSync(join(fixturesDir, "invalid")).filter((name) =>
      name.endsWith(".json"),
    );
    expect(names.length).toBeGreaterThanOrEqual(20);
    for (const name of names) {
      const record = JSON.parse(
        readFileSync(join(fixturesDir, "invalid", name), "utf8"),
      ) as unknown;
      expect(validate(record), name).toBe(false);
    }
  });
});

describe("lifecycleEventProblems", () => {
  const marker = () => {
    const record = records().find((entry) => entry.lifecycle_type === "loss_marker");
    if (!record?.loss_marker) throw new Error("the fixture must carry a loss marker");
    return { record, base: record.loss_marker };
  };

  it("accepts an ordered range whose count agrees", () => {
    const { record, base } = marker();
    record.loss_marker = { ...base, from_sequence: "3", to_sequence: "5", count: "3" };
    expect(lifecycleEventProblems(record)).toEqual([]);
    record.loss_marker = { ...base, from_sequence: "3", to_sequence: "5", count: null };
    expect(lifecycleEventProblems(record)).toEqual([]);
  });

  it("reports a reversed range, a disagreeing count and a missing member", () => {
    const reversed = marker();
    reversed.record.loss_marker = {
      ...reversed.base,
      from_sequence: "5",
      to_sequence: "3",
      count: null,
    };
    expect(lifecycleEventProblems(reversed.record)).toEqual([
      "loss_marker.from_sequence is after to_sequence",
    ]);
    const disagreeing = marker();
    disagreeing.record.loss_marker = {
      ...disagreeing.base,
      from_sequence: "3",
      to_sequence: "5",
      count: "2",
    };
    expect(lifecycleEventProblems(disagreeing.record)).toEqual([
      "loss_marker.count disagrees with the sequence range",
    ]);
    const missing = marker();
    missing.record.loss_marker = null;
    expect(lifecycleEventProblems(missing.record)).toEqual(["loss_marker requires loss_marker"]);
  });
});
