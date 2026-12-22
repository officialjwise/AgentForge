// The .env file of this checkout. A value that exists is never replaced, and only names are printed.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { secrets } from "../identity/store.mjs";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const read = (file) => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : undefined);
// Creates the file from its template, or adds what the template has gained since.
export function complete(file = root + ".env", template = root + ".env.example") {
  const draft = readFileSync(template, "utf8");
  const text = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const known = parseEnv(text ?? "");
  const wanted = parseEnv(draft);
  let shared;
  // The identity stack and the API hold the two ends of the same keys.
  const generate = (name) =>
    /^OIDC_\w+_KEY$/.test(name) ? (shared ??= secrets())[name] : randomBytes(32).toString("hex");
  const value = (name) => known[name] ?? (wanted[name] || generate(name));
  const missing = Object.keys(wanted).filter((name) => !(name in known));
  if (missing.length) {
    const next =
      text === undefined
        ? draft.replace(/^(\w+)=.*$/gm, (_, name) => name + "=" + value(name))
        : text.replace(/\n*$/, "\n") + missing.map((n) => n + "=" + value(n) + "\n").join("");
    writeFileSync(file + "." + process.pid, next, { flag: "wx", mode: 0o600 });
    renameSync(file + "." + process.pid, file);
  }
  if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
  return { created: text === undefined, missing };
}
// `pnpm backend:test` deletes the volumes of its stack, so the name has to say what it is.
export const disposable = (env) => /^[a-z0-9][a-z0-9-]*-test$/.test(env.COMPOSE_PROJECT_NAME ?? "");
