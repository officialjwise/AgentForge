import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type JsonObject, canonicalize, taggedHash } from "./support/evidence-access";

// The contracts of ForgeRuntime (Phase 4A). Go writes and reads them in services/sandbox-manager;
// this file checks them with other code.

const read = (path: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL("../" + path, import.meta.url)), "utf8")) as never;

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
  const { tag, valid }: Vectors = read("fixtures/runtime/run-spec/vectors.v1.json");
  it.each(valid)("$name", ({ projection, canonical, spec_hash }) => {
    expect(canonicalize(projection)).toBe(canonical);
    expect(taggedHash(tag, canonical)).toBe(spec_hash);
  });
});
