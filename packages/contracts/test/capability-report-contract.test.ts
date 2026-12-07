import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  CAPABILITY_REPORT_SCHEMA_ID,
  CAPABILITY_REPORT_SCHEMA_MAJOR,
  CAPABILITY_REPORT_SCHEMA_MINOR,
  CAPABILITY_REPORT_V1_SCHEMA_FILE,
  HOOK_STATUSES,
  SOURCE_KINDS,
  type CapabilityReportV1,
} from "../src/index";

// Capability report contract (Phase 1B). The example below is built in this test to exercise the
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
    schema_version: "1.0",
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
  };
}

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

  it("requires every field", () => {
    expect([...(schema["required"] as string[])].sort()).toEqual(
      Object.keys(schema.properties).sort(),
    );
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
