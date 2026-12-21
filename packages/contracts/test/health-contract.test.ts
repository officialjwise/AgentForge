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
  COVERAGE_STATUSES,
  FILE_KERNEL_COUNTERS,
  FILE_OPEN_MODES,
  HEALTH_V1_1_FIELDS,
  HEALTH_V1_2_FIELDS,
  HEALTH_V1_3_FIELDS,
  HEALTH_V1_SCHEMA_FILE,
  DRAIN_RESULTS,
  HOOK_DETACH_REASONS,
  HOOK_STATES,
  HOOK_STATUSES,
  HOOK_V1_4_FIELDS,
  NETWORK_KERNEL_COUNTERS,
  NOT_OBSERVED,
  SENSOR_ARCHITECTURES,
  SOURCE_KINDS,
  WIRE_PARSE_ERROR_CODES,
  WIRE_PARSE_ERROR_CODES_V1_0,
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
// Phase 1C: a snapshot with the file and network groups and the coverage report, also written by
// the native code.
const fileNetFixturePath = join(
  contractsDir,
  "fixtures",
  "sensor",
  "health",
  "file-net.synthetic.v1.json",
);
const fileNetFixture = () =>
  JSON.parse(readFileSync(fileNetFixturePath, "utf8")) as HealthSnapshotV1;
const OPTIONAL_FIELDS: readonly string[] = [
  ...HEALTH_V1_1_FIELDS,
  ...HEALTH_V1_2_FIELDS,
  ...HEALTH_V1_3_FIELDS,
];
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
    ).toEqual([...WIRE_PARSE_ERROR_CODES_V1_0]);
    // Codes added later are optional keys, so that older records stay valid.
    expect(
      Object.keys(
        at(
          schema,
          "properties",
          "counters",
          "properties",
          "parser",
          "properties",
          "rejected_by_code",
          "properties",
        ),
      ),
    ).toEqual([...WIRE_PARSE_ERROR_CODES]);
  });

  it("requires every 1.0 field, so that unknown values are explicit nulls", () => {
    expect([...(schema["required"] as string[])].sort()).toEqual(
      Object.keys(schema.properties)
        .filter((name) => !OPTIONAL_FIELDS.includes(name))
        .sort(),
    );
  });

  it("keeps the 1.1 fields optional, so that 1.0 records stay valid", () => {
    const validate = compile();
    const record = fixture() as unknown as Record<string, unknown>;
    for (const name of OPTIONAL_FIELDS) delete record[name];
    const counters = record["counters"] as Record<string, unknown> & {
      normalizer: Record<string, string>;
      parser: { rejected_by_code: Record<string, string> };
    };
    delete counters["lifecycle"];
    delete counters.normalizer["dropped_by_policy"];
    delete counters.parser.rejected_by_code["invalid_field_value"];
    record["schema_version"] = "1.0";
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
  });

  it("keeps the 1.2 fields optional, so that 1.1 records stay valid", () => {
    const validate = compile();
    const record = fixture() as unknown as Record<string, unknown>;
    for (const name of [...HEALTH_V1_2_FIELDS, ...HEALTH_V1_3_FIELDS]) delete record[name];
    delete (record["counters"] as Record<string, unknown>)["lifecycle"];
    record["schema_version"] = "1.1";
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
  });

  it("keeps the 1.3 fields optional, so that 1.2 records stay valid", () => {
    const validate = compile();
    const record = fixture() as unknown as Record<string, unknown>;
    for (const name of HEALTH_V1_3_FIELDS) delete record[name];
    delete (record["counters"] as Record<string, unknown>)["lifecycle"];
    record["schema_version"] = "1.2";
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
  });

  it("matches the TypeScript constants of the 1.2 additions", () => {
    const groups = at(schema, "properties", "kernel_groups", "properties");
    expect(at(groups, "file")["required"]).toEqual([...FILE_KERNEL_COUNTERS]);
    expect(at(groups, "network")["required"]).toEqual([...NETWORK_KERNEL_COUNTERS]);
    const coverage = at(schema, "properties", "coverage", "properties");
    expect(at(coverage, "architecture")["enum"]).toEqual([...SENSOR_ARCHITECTURES]);
    expect(at(coverage, "file_open_mode")["enum"]).toEqual([...FILE_OPEN_MODES]);
    expect(at(coverage, "operations", "items", "properties", "status")["enum"]).toEqual([
      ...COVERAGE_STATUSES,
    ]);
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
      n(c.normalizer.filtered) +
        n(c.normalizer.dropped_by_policy ?? "0") +
        n(c.normalizer.failed) +
        n(c.normalizer.normalized),
    );
    // From 1.3, lifecycle records join the stream after the normalizer.
    expect(n(c.normalizer.normalized) + n(c.lifecycle?.generated ?? "0")).toBe(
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

  it("is a 1.4 record whose non-kernel source reports the kernel parts as null", () => {
    expect(fixture().schema_version).toBe("1.4");
    expect(fixture().kernel_counters).toBeNull();
    expect(fixture().kernel_groups).toBeNull();
    expect(fixture().coverage).toBeNull();
  });
});

describe("health fixture with file and network groups (1.2)", () => {
  it("is one line of JSON that validates against the schema", () => {
    const text = readFileSync(fileNetFixturePath, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.trimEnd().includes("\n")).toBe(false);
    const validate = compile();
    expect(validate(fileNetFixture()), JSON.stringify(validate.errors)).toBe(true);
    expect(fileNetFixture().source_kind).toBe("synthetic_fixture");
  });

  it("reconciles the group counters as the schema documents", () => {
    const record = fileNetFixture();
    const groups = record.kernel_groups;
    const n = (value: string) => BigInt(value);
    if (!groups?.file || !groups.network || !record.kernel_counters) {
      throw new Error("the fixture must carry both groups");
    }
    const f = groups.file;
    expect(n(f.enter_seen)).toBe(n(f.enter_filtered) + n(f.stored) + n(f.store_failed));
    expect(n(f.exit_seen)).toBe(
      n(f.exit_filtered) +
        n(f.exit_without_enter) +
        n(f.skipped_by_mode) +
        n(f.emitted) +
        n(f.rb_reserve_failed),
    );
    const net = groups.network;
    expect(n(net.seen)).toBe(
      n(net.filtered) +
        n(net.unattributed_transitions) +
        n(net.intermediate) +
        n(net.emitted) +
        n(net.rb_reserve_failed),
    );
    const k = record.kernel_counters;
    expect(n(groups.seq_allocated)).toBe(
      n(k.emitted) +
        n(k.rb_reserve_failed) +
        n(f.emitted) +
        n(f.rb_reserve_failed) +
        n(net.emitted) +
        n(net.rb_reserve_failed),
    );
  });

  it("lists every operation with a status and everything that is never observed", () => {
    const coverage = fileNetFixture().coverage;
    if (!coverage) throw new Error("the fixture must carry coverage");
    expect(coverage.not_observed).toEqual([...NOT_OBSERVED]);
    const legacy = coverage.operations.filter((entry) =>
      ["open", "creat", "unlink", "rename"].includes(entry.via),
    );
    expect(legacy.length).toBe(4);
    // The fixture describes an aarch64 collector, where the legacy calls do not exist.
    expect(coverage.architecture).toBe("aarch64");
    for (const entry of legacy) expect(entry.status).toBe("not_applicable");
  });

  it("rejects unknown group counters, statuses and identifiers", () => {
    const validate = compile();
    const extra = fileNetFixture() as unknown as {
      kernel_groups: { file: Record<string, string> };
    };
    extra.kernel_groups.file["extra"] = "1";
    expect(validate(extra)).toBe(false);
    const status = fileNetFixture();
    (status.coverage?.operations[0] as { status: string }).status = "observed";
    expect(validate(status)).toBe(false);
    const item = fileNetFixture();
    item.coverage?.not_observed.push("Not An Identifier");
    expect(validate(item)).toBe(false);
  });
});

describe("health 1.3 additions", () => {
  const n = (value: string) => BigInt(value);

  it("reports per-stage loss that agrees with the counters", () => {
    for (const record of [fixture(), fileNetFixture()]) {
      const c = record.counters;
      const loss = record.loss;
      if (!loss) throw new Error("a 1.3 record carries loss");
      expect(n(loss.staging)).toBe(n(c.source.dropped_at_source));
      expect(n(loss.pipeline)).toBe(
        n(c.parser.rejected) +
          n(c.normalizer.failed) +
          n(c.sequencer.exhausted_drops) +
          n(c.queue.dropped_newest) +
          n(c.queue.dropped_oldest) +
          n(c.queue.block_timeouts) +
          n(c.queue.rejected_closed) +
          n(c.queue.cleared) +
          n(c.sink.rejected),
      );
      const kernelParts = [
        record.kernel_counters?.rb_reserve_failed,
        record.kernel_groups?.file?.rb_reserve_failed,
        record.kernel_groups?.network?.rb_reserve_failed,
      ].filter((value): value is string => value !== undefined);
      if (kernelParts.length === 0) {
        expect(loss.kernel).toBeNull();
      } else {
        expect(loss.kernel).toBe(String(kernelParts.reduce((sum, v) => sum + n(v), 0n)));
      }
    }
  });

  it("carries the delivery provider's spool and delivery metrics, or null without one", () => {
    const record = fixture();
    expect(record.spool?.bytes_limit).toBe("1048576");
    expect(record.delivery?.ack_latency.samples).toBe("4");
    expect(record.delivery?.end_to_end_latency.p99_ms).toBeNull();
    expect(record.extended_degraded_reasons).toEqual(["receiver_unreachable"]);
    const plain = fileNetFixture();
    expect(plain.spool).toBeNull();
    expect(plain.delivery).toBeNull();
    expect(plain.loss?.spool).toBeNull();
    expect(plain.loss?.transport).toBeNull();
  });

  it("accepts a starting record whose hooks are not attempted yet (DEC-1C-04)", () => {
    const validate = compile();
    const starting = {
      ...fixture(),
      state: "starting",
      degraded_reasons: [],
      attach_attempted: false,
      hooks: [{ name: "mock.fixture_replay", status: "not_attempted", detail: "" }],
    };
    expect(validate(starting), JSON.stringify(validate.errors)).toBe(true);
  });

  it("rejects malformed digests, build tokens, reasons and profiles", () => {
    const validate = compile();
    const bad: Record<string, unknown>[] = [
      { binary_digest: "sha256:ABC" },
      { binary_digest: "0".repeat(64) },
      { kernel_release: "6.8.0 generic" },
      { architecture: "" },
      { extended_degraded_reasons: ["Spool Full"] },
      { extended_degraded_reasons: ["spool_full", "spool_full"] },
      { attach_attempted: "yes" },
      { profile: { ...fixture().profile, clock: "system" } },
      { loss: { ...fixture().loss, extra: "1" } },
      { spool: { ...fixture().spool, records: 3 } },
    ];
    for (const change of bad) {
      expect(validate({ ...fixture(), ...change }), JSON.stringify(change)).toBe(false);
    }
    expect(validate({ ...fixture(), binary_digest: null, profile: null })).toBe(true);
  });

  it("documents the profile clock and every stage", () => {
    const profile = at(schema, "properties", "profile", "properties");
    expect(at(profile, "clock")["const"]).toBe("steady");
    expect(at(profile, "producer")["required"]).toEqual([
      "batches",
      "records",
      "poll_wait_ns",
      "parse_ns",
      "normalize_ns",
      "sequence_ns",
      "queue_push_ns",
    ]);
  });
});

// Health 1.4 (DEC-1D-122 D3 to D5, DEC-1D-123 C2).
function strip14(record: Record<string, unknown>): Record<string, unknown> {
  for (const hook of record["hooks"] as Record<string, unknown>[]) {
    for (const name of HOOK_V1_4_FIELDS) delete hook[name];
  }
  if (record["spool"]) delete (record["spool"] as Record<string, unknown>)["previous_run_unclean"];
  if (record["delivery"]) delete (record["delivery"] as Record<string, unknown>)["drain_outcome"];
  return record;
}

describe("health 1.4 additions", () => {
  const compat = (name: string) =>
    JSON.parse(
      readFileSync(join(contractsDir, "fixtures", "sensor", "compat", name), "utf8"),
    ) as Record<string, unknown>;

  it("keeps the 1.4 fields optional, so that 1.3 records stay valid", () => {
    const validate = compile();
    for (const record of [fixture(), fileNetFixture()]) {
      const old = strip14(record as unknown as Record<string, unknown>);
      old["schema_version"] = "1.3";
      expect(validate(old), JSON.stringify(validate.errors)).toBe(true);
    }
  });

  it("accepts the preserved 1.3 records, which the 1.3 writer produced", () => {
    const validate = compile();
    for (const name of [
      "health-1.3-degraded.synthetic.v1.json",
      "health-1.3-file-net.synthetic.v1.json",
    ]) {
      const record = compat(name);
      expect(record["schema_version"]).toBe("1.3");
      expect(validate(record), `${name} ${JSON.stringify(validate.errors)}`).toBe(true);
      // The 1.4 fixture is the 1.3 record plus the 1.4 members, nothing else changed.
    }
    const current = strip14(fixture() as unknown as Record<string, unknown>);
    current["schema_version"] = "1.3";
    expect(current).toEqual(compat("health-1.3-degraded.synthetic.v1.json"));
    const fileNet = strip14(fileNetFixture() as unknown as Record<string, unknown>);
    fileNet["schema_version"] = "1.3";
    expect(fileNet).toEqual(compat("health-1.3-file-net.synthetic.v1.json"));
  });

  it("matches the TypeScript constants", () => {
    const hook = at(schema, "properties", "hooks", "items", "properties");
    expect(at(hook, "attachment_result")["enum"]).toEqual([...HOOK_STATUSES]);
    expect(at(hook, "current_state")["enum"]).toEqual([...HOOK_STATES]);
    expect(at(hook, "detach_reason")["enum"]).toEqual([...HOOK_DETACH_REASONS, null]);
    const outcome = (
      at(schema, "properties", "delivery", "properties", "drain_outcome")["anyOf"] as Record<
        string,
        unknown
      >[]
    )[1];
    expect(at(outcome, "properties", "result")["enum"]).toEqual([...DRAIN_RESULTS]);
  });

  it("writes the four hook members on every hook, and they agree", () => {
    for (const record of [fixture(), fileNetFixture()]) {
      for (const hook of record.hooks) {
        for (const name of HOOK_V1_4_FIELDS) expect(hook).toHaveProperty(name);
        expect(hook.attachment_result).toBe(hook.status);
        expect(hook.monitoring_active).toBe(hook.current_state === "active");
      }
    }
  });

  it("rejects unknown hook states and detach reasons", () => {
    const validate = compile();
    const base = {
      name: "h",
      status: "attached",
      detail: "",
      attachment_result: "attached",
      current_state: "detached",
      monitoring_active: false,
      detach_reason: "stop",
    };
    expect(validate({ ...fixture(), hooks: [base] }), JSON.stringify(validate.errors)).toBe(true);
    for (const change of [
      { current_state: "paused" },
      { detach_reason: "kill" },
      { monitoring_active: "false" },
      { attachment_result: "detached" },
    ]) {
      expect(
        validate({ ...fixture(), hooks: [{ ...base, ...change }] }),
        JSON.stringify(change),
      ).toBe(false);
    }
  });

  it("states the agreement of the hook members as an annotation, which the writer keeps", () => {
    // Within major version 1 only annotations and optional properties may be added
    // (docs/api/conventions.md section 4.4), so the rule is documented, not enforced, by the schema.
    expect(String(at(schema, "properties", "hooks", "items")["$comment"])).toContain("agree");
    const agree = (hook: Record<string, unknown>) =>
      hook["current_state"] === "active"
        ? hook["monitoring_active"] === true && hook["detach_reason"] === null
        : hook["monitoring_active"] === false &&
          (hook["current_state"] === "detached") === (hook["detach_reason"] !== null);
    for (const record of [fixture(), fileNetFixture()]) {
      for (const hook of record.hooks) {
        expect(agree(hook as unknown as Record<string, unknown>), JSON.stringify(hook)).toBe(true);
      }
    }
  });

  it("accepts a drain outcome of every result and rejects malformed ones", () => {
    const validate = compile();
    const record = fixture();
    for (const result of DRAIN_RESULTS) {
      const outcome = { result, records_pending: "3", batches_acknowledged: "7" };
      expect(
        validate({
          ...record,
          state: "stopped",
          delivery: { ...record.delivery, drain_outcome: outcome },
        }),
        result,
      ).toBe(true);
    }
    const bad: unknown[] = [
      { result: "lost", records_pending: "0", batches_acknowledged: "0" },
      { result: "drained", records_pending: 0, batches_acknowledged: "0" },
      { result: "drained", records_pending: "0" },
      { result: "drained", records_pending: "0", batches_acknowledged: "0", extra: "1" },
    ];
    for (const outcome of bad) {
      expect(
        validate({ ...record, delivery: { ...record.delivery, drain_outcome: outcome } }),
        JSON.stringify(outcome),
      ).toBe(false);
    }
    expect(record.delivery?.drain_outcome).toBeNull();
  });

  it("carries previous_run_unclean as a boolean only", () => {
    const validate = compile();
    const record = fixture();
    expect(record.spool?.previous_run_unclean).toBe(false);
    expect(validate({ ...record, spool: { ...record.spool, previous_run_unclean: true } })).toBe(
      true,
    );
    for (const value of ["true", 1, null]) {
      expect(validate({ ...record, spool: { ...record.spool, previous_run_unclean: value } })).toBe(
        false,
      );
    }
  });

  it("accepts a starting record whose only reason is transport_not_started (D5)", () => {
    const validate = compile();
    expect(
      validate({
        ...fixture(),
        state: "starting",
        degraded_reasons: [],
        extended_degraded_reasons: ["transport_not_started"],
      }),
    ).toBe(true);
  });
});
