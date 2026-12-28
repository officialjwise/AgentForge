import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

// The trust file of the offline verifier (Phase 2C, ADR-0053). The same cases run through the
// verifier's own reader in native/forge-forensics/verifier/tests/trust_file_test.cpp.

const root = fileURLToPath(new URL("..", import.meta.url));

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(join(root, path), "utf8"));
}

interface TrustCase {
  name: string;
  accepted: boolean;
  schema_accepts: boolean;
  document: { keys?: unknown[] };
}

const { cases } = readJson("fixtures/evidence-verify/trust-files.json") as { cases: TrustCase[] };
const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
const isTrustFile = ajv.compile(readJson("schemas/evidence/trust.v1.schema.json") as object);
const isKeyRecord = ajv.compile(readJson("schemas/evidence/key-record.v1.schema.json") as object);

describe("trust file v1", () => {
  it("has cases of both kinds, each with a name of its own", () => {
    expect(new Set(cases.map((item) => item.name)).size).toBe(cases.length);
    expect(cases.some((item) => item.accepted)).toBe(true);
    expect(cases.some((item) => !item.accepted && item.schema_accepts)).toBe(true);
  });

  it.each(cases)("$name: the schema says what the case states", (item) => {
    expect(isTrustFile(item.document)).toBe(item.schema_accepts);
    // Whatever a verifier takes, the schema takes too.
    expect(!item.accepted || item.schema_accepts).toBe(true);
  });

  it("holds key records that fit their own contract where it is accepted", () => {
    for (const item of cases.filter((entry) => entry.accepted)) {
      for (const key of item.document.keys ?? []) {
        expect(isKeyRecord(key), item.name).toBe(true);
      }
    }
  });
});
