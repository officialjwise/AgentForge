// The addresses that nobody can take, because the web app uses them for pages of its own. The API
// refuses them and the web app reads the same file.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
const read = (path: string) =>
  JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8")) as unknown;
const list = read("addresses/reserved.v1.json") as {
  schema_version: string;
  organization: string[];
  project: string[];
};
const { components } = read("openapi/control-plane.v1.json") as {
  components: {
    schemas: Record<
      string,
      { properties: Record<string, { pattern?: string; maxLength?: number; enum?: string[] }> }
    >;
  };
};
test("the list names both kinds of address and nothing else", () => {
  expect(Object.keys(list)).toEqual(["schema_version", "organization", "project"]);
  expect(list.schema_version).toBe("1.0");
  expect(list.organization).toEqual(expect.arrayContaining(["account", "api", "auth"]));
  expect(list.project).toContain("new");
});
test.each([
  ["organization", "CreateOrganization"],
  ["project", "CreateProject"],
] as const)("every reserved %s address is one that somebody could ask for", (kind, request) => {
  // Otherwise the entry would refuse nothing, or miss what it was meant for.
  const { pattern, maxLength } = components.schemas[request]!.properties.slug!;
  for (const address of list[kind]) {
    expect(address).toMatch(new RegExp(pattern!));
    expect(address.length).toBeGreaterThanOrEqual(2);
    expect(address.length).toBeLessThanOrEqual(maxLength!);
  }
  expect(list[kind]).toEqual([...new Set(list[kind])].sort());
});
test("the contract knows the reason that the API gives", () => {
  expect(components.schemas.Problem!.properties.reason!.enum).toContain("address_reserved");
});
