import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const template = readFileSync(new URL("../../.env.example", import.meta.url), "utf8");
writeFileSync(
  new URL("../../.env", import.meta.url),
  template.replace(/^(\w+)=\s*$/gm, (_, key) => key + "=" + randomBytes(32).toString("hex")),
  { flag: "wx", mode: 0o600 },
);
