import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  MAX_WORKLOAD_REGISTRY_ENTRIES,
  WORKLOAD_CLASSES,
  WORKLOAD_REGISTRY_SCHEMA_ID,
  WORKLOAD_REGISTRY_SCHEMA_MINOR,
  WORKLOAD_REGISTRY_V1_SCHEMA_FILE,
  type WorkloadRegistryV1,
} from "../src/index";

// Workload registry contract (Phase 1D). The native configuration reader
// (native/forge-sensor/src/config.cpp) reads the same fixture entries as the workloads array of a
// configuration 1.2 in native/forge-sensor/tests/unit/config_test.cpp, so an entry both sides
// accept or reject is checked from both sides.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "sensor", "workload-registry");

type Schema = {
  required: string[];
  properties: Record<string, Record<string, unknown>>;
  $defs: Record<string, { properties: Record<string, Record<string, unknown>> }>;
};
const schema = JSON.parse(
  readFileSync(join(contractsDir, WORKLOAD_REGISTRY_V1_SCHEMA_FILE), "utf8"),
) as Schema;

function compile() {
  return new Ajv2020({ allErrors: true, strict: true }).compile(schema);
}

const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8")) as unknown;

describe("workload registry schema v1", () => {
  it("matches the TypeScript constants", () => {
    expect(schema.properties["schema"]?.["const"]).toBe(WORKLOAD_REGISTRY_SCHEMA_ID);
    expect(schema.properties["workloads"]?.["maxItems"]).toBe(MAX_WORKLOAD_REGISTRY_ENTRIES);
    expect(schema.$defs["entry"]?.properties["workload_class"]?.["enum"]).toEqual([
      ...WORKLOAD_CLASSES,
    ]);
    expect(WORKLOAD_REGISTRY_SCHEMA_MINOR).toBe(0);
  });

  it("accepts the synthetic registry", () => {
    const validate = compile();
    const registry = read(join(fixturesDir, "registry.synthetic.v1.json")) as WorkloadRegistryV1;
    expect(validate(registry), JSON.stringify(validate.errors)).toBe(true);
    expect(registry.workloads.map((entry) => entry.workload_class ?? null)).toEqual([
      "synthetic_test",
      "build_test",
      "deployed",
      null,
    ]);
  });

  it("rejects every invalid fixture", () => {
    const validate = compile();
    const invalid = readdirSync(join(fixturesDir, "invalid")).filter((name) =>
      name.endsWith(".json"),
    );
    expect(invalid.length).toBeGreaterThanOrEqual(12);
    for (const name of invalid) {
      expect(validate(read(join(fixturesDir, "invalid", name))), name).toBe(false);
    }
  });

  it("has no field that grants access", () => {
    const fields = Object.keys(schema.$defs["entry"]?.properties ?? {});
    for (const forbidden of ["permissions", "role", "token", "credentials", "allow"]) {
      expect(fields).not.toContain(forbidden);
    }
  });
});
