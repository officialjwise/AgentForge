import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  MAX_REDACTION_RULES,
  REDACTION_ACTIONS,
  REDACTION_DEFAULT_ACTIONS,
  REDACTION_POLICY_SCHEMA_ID,
  REDACTION_POLICY_SCHEMA_MINOR,
  REDACTION_POLICY_V1_SCHEMA_FILE,
  type RedactionPolicyV1,
} from "../src/index";

// Path redaction policy contract (Phase 1C). The native reader
// (native/forge-sensor/src/config.cpp, parse_redaction_policy) reads the same fixture files in
// native/forge-sensor/tests/unit/redaction_test.cpp, so a policy both sides accept or reject is
// checked from both sides.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "sensor", "redaction");

type Schema = { required: string[]; properties: Record<string, Record<string, unknown>> };
const schema = JSON.parse(
  readFileSync(join(contractsDir, REDACTION_POLICY_V1_SCHEMA_FILE), "utf8"),
) as Schema;

function compile() {
  return new Ajv2020({ allErrors: true, strict: true }).compile(schema);
}

function read(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

const policy = () => read(join(fixturesDir, "policy.synthetic.v1.json")) as RedactionPolicyV1;

describe("redaction policy schema v1", () => {
  it("matches the TypeScript constants", () => {
    expect(schema.properties["schema"]?.["const"]).toBe(REDACTION_POLICY_SCHEMA_ID);
    expect(schema.properties["default_action"]?.["enum"]).toEqual([...REDACTION_DEFAULT_ACTIONS]);
    const rules = schema.properties["rules"] as {
      maxItems: number;
      items: { properties: Record<string, Record<string, unknown>> };
    };
    expect(rules.maxItems).toBe(MAX_REDACTION_RULES);
    expect(rules.items.properties["action"]?.["enum"]).toEqual([...REDACTION_ACTIONS]);
    expect(schema.required).toEqual(Object.keys(schema.properties));
    expect(REDACTION_POLICY_SCHEMA_MINOR).toBe(0);
  });

  it("does not let a policy write unmatched paths in full", () => {
    expect(REDACTION_DEFAULT_ACTIONS).not.toContain("verbatim");
    const validate = compile();
    expect(validate({ ...policy(), default_action: "verbatim" })).toBe(false);
  });

  it("has no hashing action", () => {
    for (const action of REDACTION_ACTIONS) expect(action).not.toMatch(/hash/);
  });
});

describe("redaction policy fixtures", () => {
  it("accepts the synthetic policy", () => {
    const validate = compile();
    expect(validate(policy()), JSON.stringify(validate.errors)).toBe(true);
    // Rules are ordered most specific first: the first match decides.
    expect(policy().rules.map((rule) => rule.prefix)).toEqual([
      "/srv/synthetic/work/private",
      "/srv/synthetic/work",
      "/srv/synthetic",
    ]);
  });

  it("rejects every file under invalid/", () => {
    const validate = compile();
    const names = readdirSync(join(fixturesDir, "invalid")).sort();
    expect(names.length).toBe(12);
    for (const name of names) {
      expect(validate(read(join(fixturesDir, "invalid", name))), name).toBe(false);
    }
  });

  it("accepts the reader-only cases, which only a reader can reject", () => {
    // JSON Schema cannot say that two rules must not share a prefix; the native reader does.
    const validate = compile();
    const names = readdirSync(join(fixturesDir, "reader-only")).sort();
    expect(names).toEqual(["duplicate-prefix.json"]);
    for (const name of names) {
      const document = read(join(fixturesDir, "reader-only", name)) as RedactionPolicyV1;
      expect(validate(document), JSON.stringify(validate.errors)).toBe(true);
      const prefixes = document.rules.map((rule) => rule.prefix);
      expect(new Set(prefixes).size).toBeLessThan(prefixes.length);
    }
  });
});
