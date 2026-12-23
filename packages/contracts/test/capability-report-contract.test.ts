import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  CAPABILITY_REPORT_SCHEMA_ID,
  CAPABILITY_REPORT_SCHEMA_MAJOR,
  CAPABILITY_REPORT_SCHEMA_MINOR,
  CAPABILITY_REPORT_V1_1_FIELDS,
  CAPABILITY_REPORT_V1_SCHEMA_FILE,
  HEALTH_V1_SCHEMA_FILE,
  HOOK_GROUP_MODES,
  HOOK_STATUSES,
  HOOK_V1_4_FIELDS,
  NOT_OBSERVED,
  SOURCE_KINDS,
  type CapabilityReportV1,
} from "../src/index";

// Capability report contract (Phase 1B; 1.1 in Phase 1C). The example below is built in this test to exercise the
// schema; it is not an observation of any host.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
type Schema = Record<string, unknown> & { properties: Record<string, Record<string, unknown>> };
const schema = JSON.parse(
  readFileSync(join(contractsDir, CAPABILITY_REPORT_V1_SCHEMA_FILE), "utf8"),
) as Schema;
const compile = () =>
  new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true }).compile(schema);

function example(): CapabilityReportV1 {
  return {
    schema: CAPABILITY_REPORT_SCHEMA_ID,
    schema_version: "1.1",
    collector_id: "schema-example-collector",
    generated_by: "forge_sensor_smoke",
    host_confirmed: true,
    kernel_release: "0.0.0-schema-example",
    architecture: "aarch64",
    boot_id: "00000000-0000-4000-8000-000000000001",
    btf_present: true,
    source_kind: "mock",
    hooks: [
      { name: "tp_btf/sched_process_exec", status: "attached", detail: "required" },
      { name: "tp_btf/sched_process_exit", status: "attached", detail: "required" },
    ],
    map_types: ["ringbuf", "hash", "percpu_array"],
    ring_buffer_bytes: 262144,
    cgroup_allowlist_size: 1,
    capabilities: {
      uid: 1000,
      euid: 1000,
      effective: ["cap_perfmon", "cap_bpf"],
      permitted: ["cap_perfmon", "cap_bpf"],
      inheritable: ["cap_perfmon", "cap_bpf"],
      ambient: ["cap_perfmon", "cap_bpf"],
      bounding_has_sys_admin: false,
    },
    libbpf_version: "1.3",
    skeleton_bpftool_version: "7.4.0",
    start: "ok",
    start_error: null,
    coverage: {
      architecture: "aarch64",
      file_open_mode: "all",
      operations: [
        { operation: "process_exec", via: "sched_process_exec", status: "attached" },
        { operation: "file_open", via: "openat", status: "attached" },
        { operation: "file_open", via: "open", status: "not_applicable" },
        { operation: "tcp_connect", via: "inet_sock_set_state", status: "not_attempted" },
      ],
      not_observed: [...NOT_OBSERVED],
    },
    hook_groups: { file: "required", network: "off" },
    redaction_policy_version: "schema-example-policy-1",
  };
}

describe("capability report 1.2 hook state (DEC-1D-122 D3)", () => {
  const health = JSON.parse(
    readFileSync(join(contractsDir, "schemas", "sensor", "health.v1.schema.json"), "utf8"),
  ) as Schema;
  const hookItems = (s: Schema) => (s.properties["hooks"]?.["items"] ?? {}) as Schema;

  it("describes the hook state members exactly as the health contract does", () => {
    for (const name of HOOK_V1_4_FIELDS) {
      expect(hookItems(schema).properties[name]).toEqual(hookItems(health).properties[name]);
    }
    expect(hookItems(schema)["$comment"]).toEqual(hookItems(health)["$comment"]);
  });

  it("accepts a 1.2 report with the members and keeps 1.1 reports valid", () => {
    const validate = compile();
    const report = example() as unknown as Record<string, unknown>;
    report["schema_version"] = "1.2";
    report["hooks"] = [
      {
        name: "tp_btf/sched_process_exec",
        status: "attached",
        detail: "required",
        attachment_result: "attached",
        current_state: "active",
        monitoring_active: true,
        detach_reason: null,
      },
    ];
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(example()), JSON.stringify(validate.errors)).toBe(true);
    (report["hooks"] as Record<string, unknown>[])[0]!["current_state"] = "paused";
    expect(validate(report)).toBe(false);
  });
});

describe("sensor capability report v1 schema", () => {
  it("compiles in strict mode and matches the TypeScript constants", () => {
    expect(() => compile()).not.toThrow();
    expect(schema.properties["schema"]?.["const"]).toBe(CAPABILITY_REPORT_SCHEMA_ID);
    expect(
      new RegExp(String(schema.properties["schema_version"]?.["pattern"])).test(
        `${CAPABILITY_REPORT_SCHEMA_MAJOR}.${CAPABILITY_REPORT_SCHEMA_MINOR}`,
      ),
    ).toBe(true);
    expect(schema.properties["source_kind"]?.["enum"]).toEqual([...SOURCE_KINDS]);
    const hookStatus = (
      (schema.properties["hooks"]?.["items"] as Schema).properties["status"] as Record<
        string,
        unknown
      >
    )["enum"];
    expect(hookStatus).toEqual([...HOOK_STATUSES]);
  });

  it("requires every 1.0 field and keeps the 1.1 fields optional", () => {
    const added: readonly string[] = CAPABILITY_REPORT_V1_1_FIELDS;
    expect([...(schema["required"] as string[])].sort()).toEqual(
      Object.keys(schema.properties)
        .filter((name) => !added.includes(name))
        .sort(),
    );
    const validate = compile();
    const old = example() as unknown as Record<string, unknown>;
    for (const name of CAPABILITY_REPORT_V1_1_FIELDS) delete old[name];
    old["schema_version"] = "1.0";
    expect(validate(old), JSON.stringify(validate.errors)).toBe(true);
  });

  it("describes coverage exactly as the health contract does", () => {
    const health = JSON.parse(
      readFileSync(join(contractsDir, HEALTH_V1_SCHEMA_FILE), "utf8"),
    ) as Schema;
    const withoutDescription = (value: Record<string, unknown> | undefined) => {
      const { description: _ignored, ...rest } = value ?? {};
      return rest;
    };
    expect(withoutDescription(schema.properties["coverage"])).toEqual(
      withoutDescription(health.properties["coverage"]),
    );
    const groups = schema.properties["hook_groups"] as Schema;
    expect(groups.properties["file"]?.["enum"]).toEqual([...HOOK_GROUP_MODES]);
    expect(groups.properties["network"]?.["enum"]).toEqual([...HOOK_GROUP_MODES]);
  });

  it("accepts a failed start without coverage and rejects unknown coverage values", () => {
    const validate = compile();
    expect(
      validate({ ...example(), start: "failed", start_error: "load failed", coverage: null }),
      JSON.stringify(validate.errors),
    ).toBe(true);
    expect(validate({ ...example(), redaction_policy_version: null })).toBe(true);
    const status = example();
    (status.coverage?.operations[0] as { status: string }).status = "observed";
    expect(validate(status)).toBe(false);
    expect(validate({ ...example(), hook_groups: { file: "on", network: "off" } })).toBe(false);
    expect(validate({ ...example(), hook_groups: { file: "off" } })).toBe(false);
  });

  it("accepts a well-formed report and a failed start", () => {
    const validate = compile();
    expect(validate(example()), JSON.stringify(validate.errors)).toBe(true);
    const failed = {
      ...example(),
      start: "failed",
      start_error: "required hook failed to attach",
      hooks: [{ name: "tp_btf/sched_process_exec", status: "failed", detail: "load failed" }],
    };
    expect(validate(failed), JSON.stringify(validate.errors)).toBe(true);
  });

  it("rejects unknown fields, bad capability names and unknown hook statuses", () => {
    const validate = compile();
    expect(validate({ ...example(), extra: 1 })).toBe(false);
    const caps = example();
    caps.capabilities.effective = ["CAP_BPF"];
    expect(validate(caps)).toBe(false);
    const hook = example() as unknown as { hooks: { status: string }[] };
    (hook.hooks[0] as { status: string }).status = "detached";
    expect(validate(hook)).toBe(false);
  });
});
