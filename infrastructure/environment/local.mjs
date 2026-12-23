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
  // Whoever copied the template by hand has empty lines where a value has to be generated.
  const missing = Object.keys(wanted).filter(
    (name) => !(name in known) || (!known[name] && !wanted[name]),
  );
  if (missing.length) {
    let shared;
    // The identity stack and the API hold the two ends of the same keys.
    const generate = (name) =>
      /^OIDC_\w+_KEY$/.test(name) ? (shared ??= secrets())[name] : randomBytes(32).toString("hex");
    let next = text ?? draft;
    for (const name of missing) {
      const line = name + "=" + (wanted[name] || generate(name));
      const place = new RegExp(`^${name}=.*$`, "m");
      next = place.test(next)
        ? next.replace(place, () => line)
        : next.replace(/\n*$/, "\n") + line + "\n";
    }
    writeFileSync(file + "." + process.pid, next, { flag: "wx", mode: 0o600 });
    renameSync(file + "." + process.pid, file);
  }
  if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
  return { created: text === undefined, missing };
}
// `pnpm backend:test` deletes the volumes of its stack, so the name has to say what it is.
export const disposable = (env) => /^[a-z0-9][a-z0-9-]*-test$/.test(env.COMPOSE_PROJECT_NAME ?? "");
