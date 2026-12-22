// Creates .env from the template, or adds what the template has gained since. A value that exists
// is never replaced, and only names are printed.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse, secrets } from "../identity/store.mjs";
const at = (name) => fileURLToPath(new URL("../../" + name, import.meta.url));
const file = at(".env");
const template = readFileSync(at(".env.example"), "utf8");
const text = existsSync(file) ? readFileSync(file, "utf8") : undefined;
const known = parse(text ?? "");
const wanted = parse(template);
let shared;
// The identity stack and the API hold the two ends of the same keys.
const generate = (name) =>
  /^OIDC_\w+_KEY$/.test(name) ? (shared ??= secrets())[name] : randomBytes(32).toString("hex");
const value = (name) => known[name] ?? (wanted[name] || generate(name));
const missing = Object.keys(wanted).filter((name) => !(name in known));
if (missing.length) {
  const next =
    text === undefined
      ? template.replace(/^(\w+)=.*$/gm, (_, name) => name + "=" + value(name))
      : text.replace(/\n*$/, "\n") + missing.map((n) => n + "=" + value(n) + "\n").join("");
  const draft = file + "." + process.pid;
  writeFileSync(draft, next, { flag: "wx", mode: 0o600 });
  renameSync(draft, file);
}
console.log(
  text === undefined ? "Created .env" : missing.length ? "Added to .env:" : ".env is complete",
  text === undefined ? "" : missing.join(" "),
);
