// Keeps the files the themes share with the web applications identical to their source, and finds
// which Keycloak templates changed in a new release.
//   node sync.mjs                        copy the shared files from packages/ui
//   node sync.mjs --check                fail when a shared file or a pinned asset differs
//   node sync.mjs --upstream <directory> compare the replaced templates with an extracted Keycloak
//                                        theme directory (themes/README.md explains how to get it)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const resources = join(here, "agentforge/login/resources");
const ui = fileURLToPath(new URL("../../../packages/ui/src/", import.meta.url));
const shared = {
  "css/tokens.css": "tokens.css",
  "css/workspace.css": "workspace.css",
  "img/favicon.svg": "brand/app-icon.svg",
};
const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const record = JSON.parse(readFileSync(join(here, "upstream.json"), "utf8"));

export function differences() {
  const found = [];
  for (const [copy, source] of Object.entries(shared))
    if (existsSync(ui + source) && digest(ui + source) !== digest(join(resources, copy)))
      found.push(`${copy} differs from packages/ui/src/${source}`);
  for (const [file, expected] of Object.entries(record.assets))
    if (digest(join(resources, file)) !== expected)
      found.push(`${file} is not the reviewed file recorded in upstream.json`);
  return found;
}
// Returns the replaced templates whose original changed or disappeared.
export function changedUpstream(directory) {
  return Object.entries(record.templates).flatMap(([file, { from, sha256 }]) => {
    const original = join(directory, from);
    if (!existsSync(original)) return [`${file}: ${from} no longer exists`];
    return digest(original) === sha256 ? [] : [`${file}: ${from} changed`];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, directory] = process.argv.slice(2);
  let problems = [];
  if (mode === "--upstream") {
    if (!directory) throw Error("Usage: node sync.mjs --upstream <extracted theme directory>");
    problems = changedUpstream(directory);
  } else {
    if (mode !== "--check")
      for (const [copy, source] of Object.entries(shared))
        if (existsSync(ui + source))
          writeFileSync(join(resources, copy), readFileSync(ui + source));
    problems = differences();
  }
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log(
    mode === "--upstream"
      ? `None of the ${Object.keys(record.templates).length} replaced templates changed upstream.`
      : "The shared theme files match their source.",
  );
}
