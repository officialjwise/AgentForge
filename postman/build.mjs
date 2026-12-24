// Writes the Postman collections, the environment templates and the coverage table. With --check it
// writes nothing and fails when a file is out of date.
//   pnpm postman:build | pnpm postman:check
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { collection } from "./collection.mjs";
import { contract, published, root } from "./contract.mjs";
import { covered, inside, table } from "./coverage.mjs";
import * as customer from "./customer.mjs";
import { environments } from "./environments.mjs";
import * as staff from "./staff.mjs";

const { format, resolveConfig } = createRequire(root + "package.json")("prettier");
// Each file is for people of one kind, and each of its parts is one contract at one address. The staff's
// file has two: what they do in the administration, and what they read at the customer API with the
// ticket of a customer who agreed.
export const surfaces = [
  {
    ...customer,
    key: "customer",
    file: "agentforge-customer.postman_collection.json",
    matrix: published("authz/permission-matrix.v1.json"),
    parts: [
      {
        title: "Customer API",
        program: "customer",
        document: published("openapi/control-plane.v1.json"),
        address: "base_url",
      },
    ],
  },
  {
    ...staff,
    key: "staff",
    file: "agentforge-staff.postman_collection.json",
    matrix: published("authz/platform-matrix.v1.json"),
    parts: [
      {
        title: "Administration API",
        program: "administration",
        document: published("openapi/administration.v1.json"),
        address: "base_url",
      },
      {
        title: "Support access",
        program: "customer",
        document: published("openapi/support.v1.json"),
        address: "support_url",
      },
    ],
  },
];
export const load = ({ parts, examples }) => contract(parts, examples);
// Each contract of a collection, compared with the requests to its address.
export const compared = ({ parts }, c, built) =>
  parts.map(({ title, program, address }) => {
    const operations = c.operations.filter((o) => o.address === address);
    return { title, program, address, ...covered(operations, built) };
  });

export function files() {
  const made = {};
  const collections = [];
  for (const surface of surfaces) {
    const c = load(surface);
    const built = collection(c, surface);
    made[surface.file] = JSON.stringify(built);
    collections.push({
      name: surface.name,
      parts: compared(surface, c, built),
      ...inside(built),
    });
  }
  for (const [name, values] of Object.entries(environments))
    made[`environments/${name}.postman_environment.json`] = JSON.stringify(values);
  made["coverage.md"] = table(collections);
  return made;
}
if (process.argv[1] === import.meta.filename) {
  const check = process.argv.includes("--check");
  const stale = [];
  for (const [name, text] of Object.entries(files())) {
    const path = root + "postman/" + name;
    const out = name.endsWith(".json")
      ? await format(text, { ...(await resolveConfig(path)), filepath: path })
      : text;
    if (existsSync(path) && readFileSync(path, "utf8") === out) continue;
    stale.push(name);
    if (!check) writeFileSync(path, out);
  }
  if (check && stale.length) {
    console.error(`Out of date: ${stale.join(", ")}. Run: pnpm postman:build`);
    process.exitCode = 1;
  } else console.log(stale.length ? "Wrote " + stale.join(", ") : "Everything is up to date");
}
