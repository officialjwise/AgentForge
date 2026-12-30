// Writes the .env templates and the tables in docs/setup/environment-variables.md. Nothing here
// decides what a variable means: that is in the gateway's variables.ts and in register.mjs.
import { variables } from "../../services/api-gateway/src/config/variables.ts";
import { groups } from "./register.mjs";

const readers = {
  api: "API",
  admin: "Administration",
  relay: "Relay",
  policy: "Decisions",
  migrate: "Commands",
  compose: "Containers",
};
const kinds = {
  integer: (v) =>
    v.source === "decision" ? "Whole minutes, set by the owner" : `${v.min ?? 1} to ${v.max}`,
  choice: (v) => v.values.join(", "),
  choices: (v) => `One or more of ${v.values.join(", ")}, separated by commas`,
  flag: () => "true or false",
  secret: () => "Secret. 32 to 128 letters, digits, `-` or `_`",
  password: () => "Secret. Printable characters without spaces",
  key: () => "Secret. EC P-256 private key (PKCS#8, base64url)",
  verifier: () => "Ed25519 public key (SPKI, base64url)",
  path: () => "Absolute path of a file",
  id: () => "1 to 128 letters, digits, `.`, `_`, `:` or `-`",
  origin: () => "Scheme, host and port, without a path. `https` on a server",
  issuer: () => "Address of the realm. `https` on a server",
  name: () => "Lowercase letters, digits and `-`",
  names: () => "Such names, separated by commas",
  host: () => "Host name or IP address",
  address: () => "One email address",
  addresses: () => "Up to 20 email addresses, separated by commas",
};
const needed = (v) => {
  if (v.optional) return "No";
  if (v.source === "local") return "On a server";
  return v.default === undefined ? "Always" : "No";
};
const origin = {
  default: "Built in",
  local: "You, for each server",
  generated: "`pnpm setup:dev`; on a server, your secret manager",
  owner: "Daniel",
  decision: "Owner decision",
  script: "Scripts",
};
const cell = (text) => String(text).replaceAll("|", "\\|");
const row = (cells) => "| " + cells.map(cell).join(" | ") + " |";
const code = (value) => (value === undefined ? "" : "`" + value + "`");
const gateway = Object.entries(variables);
const names = [...new Set(gateway.map(([, v]) => v.group))];

export function tables() {
  const out = [];
  for (const group of names) {
    out.push(`### ${group}`, "");
    out.push(row(["Variable", "What it is for", "Value", "Default", "Read by", "Needed", "From"]));
    out.push("|---|---|---|---|---|---|---|");
    for (const [name, v] of gateway)
      if (v.group === group)
        out.push(
          row([
            code(name),
            v.about,
            // A user name is written like a password, and is no secret.
            name === "SMTP_USER" ? "Printable characters without spaces" : kinds[v.kind](v),
            code(v.default),
            v.services.map((s) => readers[s]).join(", "),
            needed(v),
            origin[v.source],
          ]),
        );
    out.push("");
  }
  for (const { title, about, variables: list } of groups) {
    out.push(`### ${title}`, "", about, "");
    out.push(row(["Variable", "What it is for", "Value", "Default", "Needed for", "From"]));
    out.push("|---|---|---|---|---|---|");
    for (const [name, v] of Object.entries(list))
      out.push(
        row([
          code(name),
          v.about,
          (v.secret ? "Secret. " : "") + v.value,
          code(v.default),
          v.needed,
          v.source === "generated" ? "The setup commands" : origin[v.source],
        ]),
      );
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}

const made = "Written by `pnpm env:templates`. Change services/api-gateway/src/config/variables.ts";
const guide = "What each variable means: docs/setup/environment-variables.md";
function wrap(text, width = 96) {
  const lines = [""];
  for (const word of text.replaceAll("`", "").split(" ")) {
    if (lines.at(-1) && (lines.at(-1) + " " + word).length > width) lines.push("");
    lines[lines.length - 1] += (lines.at(-1) ? " " : "") + word;
  }
  return lines.map((l) => "# " + l);
}
const heading = (text) => ["", "# --- " + text + " " + "-".repeat(Math.max(3, 92 - text.length))];
const file = (intro, body) =>
  [...intro.flatMap((text) => wrap(text)), ...wrap(guide + "."), ...wrap(made + "."), ...body].join(
    "\n",
  ) + "\n";
const generated = gateway.filter(([, v]) => v.source === "generated" && !v.optional);
function secrets(empty = () => true) {
  const out = [];
  for (const group of names) {
    const list = generated.filter(([name, v]) => v.group === group && empty(name));
    if (list.length) out.push(...heading(group), ...list.map(([name]) => name + "="));
  }
  return out;
}
const ports = (list) => [
  ...heading("Loopback ports"),
  ...Object.entries(list).map(([name, value]) => `${name}=${value}`),
];
// Everything, one by one, with its meaning. A line without # has to be there.
function complete() {
  const out = [];
  for (const group of names) {
    out.push(...heading(group));
    for (const [name, v] of gateway) {
      if (v.group !== group) continue;
      out.push("", ...wrap(v.about));
      if (v.source === "generated") out.push(name + "=");
      else out.push(`# ${name}=${v.default ?? ""}`);
    }
  }
  return out;
}
// Built in, and still to be decided for each server.
const decided = ["AUTH_PROVIDERS", "AUTH_SELF_REGISTRATION"];
const server = (stage) => {
  const out = [...heading("Process"), "NODE_ENV=production", "AF_STAGE=" + stage];
  for (const group of names) {
    const list = gateway.filter(
      ([name, v]) =>
        v.group === group &&
        name !== "NODE_ENV" &&
        v.services.some((s) => s !== "compose") &&
        (["local", "generated", "owner", "decision"].includes(v.source) ||
          decided.includes(name)) &&
        !(v.optional && v.source === "generated") &&
        name !== "AF_STAGE",
    );
    if (!list.length) continue;
    out.push(...heading(group));
    for (const [name, v] of list) {
      const who = v.services.filter((s) => s !== "compose").map((s) => readers[s]);
      out.push("", ...wrap(`${v.about} Read by: ${who.join(", ")}.`));
      if (decided.includes(name)) out.push(`# ${name}=${v.default}`);
      else out.push((v.optional ? "# " : "") + name + "=");
    }
  }
  return out;
};
const outside =
  "The control plane reaches PostgreSQL and NATS on its own machine only, so their addresses cannot be set. Hosting them and the identity provider on other machines is planned for Phase 9.";
export const templates = () => ({
  ".env.example": file(
    [
      "Settings of a development machine. `pnpm setup:dev` copies this file to .env and fills in the empty values. Never commit .env.",
    ],
    [
      ...secrets(),
      ...ports({
        PG_PORT: 55432,
        NATS_PORT: 54222,
        API_PORT: 3001,
        ADMIN_PORT: 3002,
        POLICY_PORT: 3003,
      }),
      // The synthetic staff have an authenticator app and no passkey.
      ...heading("Staff sign-in"),
      "STAFF_FACTOR=second_factor",
    ],
  ),
  ".env.development.example": file(
    [
      "Everything the control plane can be told on a development machine. A line that starts with # shows the built-in value: copy it to .env without the # only to change something. `pnpm setup:dev` creates the other values.",
    ],
    complete(),
  ),
  ".env.test.example": file(
    [
      "The disposable database and broker of `pnpm backend:test`, beside the development ones. The command copies this file to .env.test, fills in the empty values, creates the stack and removes it at the end. It sets NODE_ENV and TEST_AUTH itself.",
    ],
    [
      ...heading("Containers"),
      "COMPOSE_PROJECT_NAME=agentforge-test",
      "PG_MEMORY=256m",
      "NATS_MEMORY=128m",
      ...ports({ PG_PORT: 55434, NATS_PORT: 54224 }),
      ...heading("Email"),
      "MAIL_DELIVERY=off",
      ...secrets(),
    ],
  ),
  ...Object.fromEntries(
    ["staging", "production"].map((stage) => [
      `.env.${stage}.example`,
      file(
        [
          `What a ${stage} server needs. This is a list, not a file to fill in and copy: give each process its own values from a secret manager, and only those it reads. A process that lacks one does not start and names what is missing.`,
          outside,
        ],
        server(stage),
      ),
    ]),
  ),
});
