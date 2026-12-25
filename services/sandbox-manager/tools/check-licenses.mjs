#!/usr/bin/env node
// Checks the licenses of the Go modules that the programs and tests of this module are built from
// (FR-SEC-004, ADR-0009 section 2). Go modules name no license, so licenses.json records the reviewed
// one with the SHA-256 of its files. A new module or a changed text fails until somebody has read it.
//
//   node tools/check-licenses.mjs        from services/sandbox-manager, with the modules downloaded
//
// Exit status: 0 every license passes, 1 one does not.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const allowed = new Set(read("../../../scripts/license-policy.json").allowed);
const { modules: reviewed } = read("./licenses.json");

const format = "{{with .Module}}{{if not .Main}}{{.Path}}\t{{.Version}}\t{{.Dir}}{{end}}{{end}}";
const used = new Set();
for (const os of ["darwin", "linux"]) {
  const out = execFileSync("go", ["list", "-deps", "-test", "-f", format, "./..."], {
    encoding: "utf8",
    env: { ...process.env, GOOS: os, CGO_ENABLED: "0" },
    maxBuffer: 1 << 26,
  });
  out
    .split("\n")
    .filter(Boolean)
    .forEach((line) => used.add(line));
}

const problems = [];
const seen = new Set();
for (const line of [...used].sort()) {
  const [path, version, dir] = line.split("\t");
  seen.add(path);
  const files = readdirSync(dir)
    .filter((name) => /^(licen[sc]e|copying|notice)/i.test(name))
    .sort();
  const hash = createHash("sha256");
  for (const name of files) hash.update(readFileSync(join(dir, name)));
  const digest = files.length > 0 ? hash.digest("hex") : "none";
  const entry = reviewed[path];
  if (entry?.sha256 !== digest) {
    problems.push(
      `${path} ${version}: not reviewed, or its text changed (${files.join(", ")}: ${digest})`,
    );
  } else if (!entry.license.split(" AND ").every((id) => allowed.has(id))) {
    problems.push(`${path} ${version}: ${entry.license} is not on the allowed list`);
  }
}
for (const path of Object.keys(reviewed)) {
  if (!seen.has(path)) problems.push(`${path}: listed and not used any more`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`${seen.size} Go modules: every license is reviewed and allowed`);
