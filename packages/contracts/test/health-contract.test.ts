import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  DEGRADED_REASONS,
  HEALTH_SCHEMA_ID,
  HEALTH_SCHEMA_MAJOR,
  HEALTH_SCHEMA_MINOR,
  HEALTH_STATES,
  HEALTH_V1_1_FIELDS,
  HEALTH_V1_SCHEMA_FILE,
  HOOK_STATUSES,
  SOURCE_KINDS,
  WIRE_PARSE_ERROR_CODES,
  type HealthSnapshotV1,
} from "../src/index";

// Health snapshot contract (Phase 1A). The fixture is written byte for byte by the native
// to_json_line(HealthSnapshot) (native/forge-sensor/tests/unit/health_test.cpp).

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
type Schema = Record<string, unknown> & {
  properties: Record<string, Record<string, unknown>>;
};
const schema = JSON.parse(
  readFileSync(join(contractsDir, HEALTH_V1_SCHEMA_FILE), "utf8"),
) as Schema;
const fixturePath = join(
  contractsDir,
  "fixtures",
  "sensor",
  "health",
  "degraded.synthetic.v1.json",
);
const fixture = () => JSON.parse(readFileSync(fixturePath, "utf8")) as HealthSnapshotV1;
const compile = () =>
  new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true }).compile(schema);

function at(value: unknown, ...path: string[]): Record<string, unknown> {
  let node: unknown = value;
  for (const key of path) node = (node as Record<string, unknown> | undefined)?.[key];
  return node as Record<string, unknown>;
}

describe("sensor health v1 schema", () => {
  it("compiles in strict JSON Schema draft 2020-12 mode", () => {
    expect(() => compile()).not.toThrow();
  });

  it("matches the TypeScript constants", () => {
    expect(schema.properties["schema"]?.["const"]).toBe(HEALTH_SCHEMA_ID);
    expect(
      new RegExp(String(schema.properties["schema_version"]?.["pattern"])).test(
        `${HEALTH_SCHEMA_MAJOR}.${HEALTH_SCHEMA_MINOR}`,
      ),
    ).toBe(true);
    expect(schema.properties["state"]?.["enum"]).toEqual([...HEALTH_STATES]);
    expect(at(schema, "properties", "degraded_reasons", "items")["enum"]).toEqual([
      ...DEGRADED_REASONS,
    ]);
    expect(at(schema, "properties", "hooks", "items", "properties", "status")["enum"]).toEqual([
      ...HOOK_STATUSES,
    ]);
    expect(schema.properties["source_kind"]?.["enum"]).toEqual([...SOURCE_KINDS]);
    expect(
      at(
        schema,
        "properties",
        "counters",
        "properties",
        "parser",
        "properties",
        "rejected_by_code",
      )["required"],
    ).toEqual([...WIRE_PARSE_ERROR_CODES]);
  });

  it("requires every 1.0 field, so that unknown values are explicit nulls", () => {
    const added: readonly string[] = HEALTH_V1_1_FIELDS;
    expect([...(schema["required"] as string[])].sort()).toEqual(
      Object.keys(schema.properties)
        .filter((name) => !added.includes(name))
        .sort(),
    );
  });

  it("keeps the 1.1 fields optional, so that 1.0 records stay valid", () => {
    const validate = compile();
    const record = fixture() as unknown as Record<string, unknown>;
    for (const name of HEALTH_V1_1_FIELDS) delete record[name];
    record["schema_version"] = "1.0";
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
  });

  it("accepts kernel counters as decimal strings and rejects unknown ones", () => {
    const validate = compile();
    const kernel = {
      seen: "40",
      filtered: "20",
      thread_exits_ignored: "2",
      emitted: "17",
      rb_reserve_failed: "1",
      read_errors: "0",
    };
    expect(
      validate({ ...fixture(), kernel_counters: kernel }),
      JSON.stringify(validate.errors),
    ).toBe(true);
    expect(validate({ ...fixture(), kernel_counters: { ...kernel, extra: "1" } })).toBe(false);
    expect(validate({ ...fixture(), kernel_counters: { ...kernel, seen: 40 } })).toBe(false);
    const { read_errors: _omitted, ...incomplete } = kernel;
    expect(validate({ ...fixture(), kernel_counters: incomplete })).toBe(false);
  });
});

describe("health fixture", () => {
  it("is one line of JSON that validates against the schema", () => {
    const text = readFileSync(fixturePath, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.trimEnd().includes("\n")).toBe(false);
    const validate = compile();
    expect(validate(fixture()), JSON.stringify(validate.errors)).toBe(true);
  });

  it("reconciles its counters as the schema documents", () => {
    const c = fixture().counters;
    const n = (value: string) => BigInt(value);
    expect(n(c.source.received)).toBe(n(c.parser.rejected) + n(c.parser.accepted));
    expect(n(c.parser.accepted)).toBe(
      n(c.normalizer.filtered) + n(c.normalizer.failed) + n(c.normalizer.normalized),
    );
    expect(n(c.normalizer.normalized)).toBe(
      n(c.sequencer.sequenced) + n(c.sequencer.exhausted_drops),
    );
    expect(n(c.sequencer.sequenced)).toBe(
      n(c.queue.pushed) +
        n(c.queue.dropped_newest) +
        n(c.queue.block_timeouts) +
        n(c.queue.rejected_closed),
    );
    expect(n(c.queue.pushed)).toBe(
      n(c.queue.popped) + n(c.queue.dropped_oldest) + n(c.queue.cleared) + n(c.queue.depth),
    );
    expect(n(c.queue.popped)).toBe(n(c.sink.submitted));
    expect(n(c.sink.submitted)).toBe(n(c.sink.accepted) + n(c.sink.rejected));
    const byCode = Object.values(c.parser.rejected_by_code).reduce((sum, v) => sum + n(v), 0n);
    expect(byCode).toBe(n(c.parser.rejected));
  });

  it("rejects unknown counters and non-decimal values", () => {
    const validate = compile();
    const extra = fixture();
    (extra.counters.queue as Record<string, string>)["extra"] = "1";
    expect(validate(extra)).toBe(false);
    const negative = fixture();
    negative.counters.sink.accepted = "-1";
    expect(validate(negative)).toBe(false);
    const leading = fixture();
    leading.uptime_ns = "01";
    expect(validate(leading)).toBe(false);
  });

  it("never labels the synthetic fixture as live", () => {
    expect(fixture().source_kind).toBe("synthetic_fixture");
  });

  it("is a 1.1 record whose non-kernel source reports kernel_counters as null", () => {
    expect(fixture().schema_version).toBe("1.1");
    expect(fixture().kernel_counters).toBeNull();
  });
});
