// The .env file of this checkout. A value that exists is never replaced, and only names are printed.
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { place, secrets } from "../identity/store.mjs";

// A failure that needs no stack trace.
export class Stop extends Error {}
export const root = fileURLToPath(new URL("../../", import.meta.url));
// Keycloak holds the public half of each of these.
export const paired = /^(STAFF_)?OIDC_\w+_KEY$/;
export const read = (file) => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : undefined);
const closeToOthers = (file) => {
  if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
};
// What .env gets besides its template: the values that the owner has decided for development machines,
// which no public file names, and a file for the anchors of this database's audit chain.
export function personal(file = root + ".env") {
  const decisions = join(place, "decisions.env");
  if (existsSync(decisions)) closeToOthers(decisions);
  const anchors = join(place, "anchors");
  mkdirSync(anchors, { recursive: true, mode: 0o700 });
  const project = read(file)?.COMPOSE_PROJECT_NAME || "agentforge-dev";
  return { AUDIT_ANCHOR_FILE: join(anchors, project + ".jsonl"), ...read(decisions) };
}
// Creates the file from its template, or adds what the template has gained since.
export function complete(file = root + ".env", template = root + ".env.example", more = {}) {
  const draft = readFileSync(template, "utf8");
  const text = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const known = parseEnv(text ?? "");
  const wanted = { ...parseEnv(draft), ...more };
  // Whoever copied the template by hand has empty lines where a value has to be generated.
  const missing = Object.keys(wanted).filter(
    (name) => !(name in known) || (!known[name] && !wanted[name]),
  );
  if (missing.length) {
    let shared;
    // The identity stack and the API hold the two ends of the same keys.
    const generate = (name) =>
      paired.test(name) ? (shared ??= secrets())[name] : randomBytes(32).toString("hex");
    let next = text ?? draft;
    for (const name of missing) {
      const line = name + "=" + (wanted[name] || generate(name));
      const present = new RegExp(`^${name}=.*$`, "m");
      next = present.test(next)
        ? next.replace(present, () => line)
        : next.replace(/\n*$/, "\n") + line + "\n";
    }
    replace(file, next);
  }
  closeToOthers(file);
  return { created: text === undefined, missing };
}
function replace(file, text) {
  writeFileSync(file + "." + process.pid, text, { flag: "wx", mode: 0o600 });
  renameSync(file + "." + process.pid, file);
}
// Gives these variables these values, where they are or at the end. Without a value their lines go. Every
// other line stays as it is.
export function change(file, values) {
  const before = readFileSync(file, "utf8");
  let text = before;
  for (const [name, value] of Object.entries(values)) {
    const present = new RegExp(`^${name}=.*\n?`, "gm"),
      line = value === undefined ? "" : `${name}=${value}\n`;
    let first = true;
    if (present.test(text))
      text = text.replace(present, () => (first ? ((first = false), line) : ""));
    else text = text.replace(/\n*$/, "\n") + line;
  }
  if (text !== before) replace(file, text);
}
// `pnpm backend:test` deletes the volumes of its stack, so the name has to say what it is.
export const disposable = (env) => /^[a-z0-9][a-z0-9-]*-test$/.test(env.COMPOSE_PROJECT_NAME ?? "");
