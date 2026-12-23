import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import type { Decision, Principal } from "../authz/v1";

// Who is calling and what was decided (3B-F09). Phase 5A and the evidence store build on both.

const read = (path: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL("../" + path, import.meta.url)), "utf8")) as never;
interface Examples<T> {
  readonly valid: Readonly<Record<string, T>>;
  readonly invalid: Readonly<
    Record<string, { readonly of: string; readonly set?: object; readonly without?: string }>
  >;
}
// These schemas use two formats. Each is checked here without another dependency.
const ajv = new Ajv2020({ allErrors: true, strictTypes: false });
ajv.addFormat("date-time", (s: string) => !Number.isNaN(Date.parse(s)));
ajv.addFormat("uri", (s: string) => URL.canParse(s));

describe.each(["principal", "decision"])("%s.v1", (name) => {
  const validate = ajv.compile(read(`authz/${name}.v1.schema.json`));
  const { valid, invalid }: Examples<Principal | Decision> = read(
    `fixtures/authz/${name}.synthetic.v1.json`,
  );
  it.each(Object.keys(valid))("accepts %s", (key) => {
    expect(validate(valid[key]), ajv.errorsText(validate.errors)).toBe(true);
  });
  it.each(Object.keys(invalid))("refuses %s", (key) => {
    const { of, set, without } = invalid[key]!;
    const example: Record<string, unknown> = { ...valid[of], ...set };
    expect(valid[of], "Unknown example " + of).toBeDefined();
    if (without) delete example[without];
    expect(validate(example)).toBe(false);
  });
});
