// Local identity stack: start, provision, inspect, stop. See docs/setup/local-development.md.
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { home, secrets, users } from "./store.mjs";
import { base32, totp } from "./totp.mjs";
import {
  Admin,
  administrator,
  drift,
  provisionRealm,
  providerState,
  reachable,
  realms,
} from "./provision.mjs";

const env = process.env;
const port = env.KC_PORT ?? "58080";
export const base = "http://localhost:" + port;
export const mail = "http://localhost:" + (env.MAIL_UI_PORT ?? "58025");
const file = fileURLToPath(new URL("../docker/compose.identity.yaml", import.meta.url));
const project = env.AF_IDENTITY_PROJECT ?? "agentforge-identity";
export const variables = {
  SMTP_RELAY_HOST: "mailpit",
  SMTP_RELAY_PORT: "1025",
  WEB_ORIGIN: env.WEB_ORIGIN ?? "http://localhost:3200",
  API_ORIGIN: env.API_ORIGIN ?? "http://localhost:" + (env.API_PORT ?? "3001"),
  ADMIN_ORIGIN: env.ADMIN_ORIGIN ?? "http://127.0.0.1:3302",
  // Not localhost: staff and customers must not share a host, because a browser shares cookies by host.
  ADMIN_API_ORIGIN: env.ADMIN_API_ORIGIN ?? "http://127.0.0.1:" + (env.ADMIN_PORT ?? "3002"),
  API_CONTAINER_ORIGIN: "http://host.docker.internal:" + (env.API_PORT ?? "3001"),
  ADMIN_API_CONTAINER_ORIGIN: "http://host.docker.internal:" + (env.ADMIN_PORT ?? "3002"),
  // The example staff have an authenticator app and no passkey, so on this machine the console lets an
  // app do. The realm file asks for a passkey wherever this is not set.
  STAFF_MINIMUM_ACR: "mfa",
};
// What the mail catcher accepts, as the one regular expression it takes: every reserved .test
// address, and the owner's own ones for trying a real Google or GitHub account.
export function recipients(list) {
  const own = list.split(",").flatMap((address) => address.trim() || []);
  if (!own.every((address) => /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(address)))
    throw Error("DEV_MAIL_ADDRESSES needs email addresses, separated by commas");
  const exact = (address) => "^" + address.toLowerCase().replace(/[.+]/g, "\\$&") + "$";
  return ["@([a-z0-9-]+\\.)*test$", ...own.map(exact)].join("|");
}
export function compose(args, options = {}) {
  const s = secrets();
  return spawnSync("docker", ["compose", "-p", project, "-f", file, ...args], {
    stdio: "inherit",
    ...options,
    // Passed in the environment only: never in arguments, which other processes can read.
    env: {
      ...env,
      KC_DB_PASSWORD: s.KC_DB_PASSWORD,
      KC_PROVISIONER_ID: s.KC_PROVISIONER_ID,
      KC_PROVISIONER_SECRET: s.KC_PROVISIONER_SECRET,
      MAIL_RECIPIENTS: recipients(s.DEV_MAIL_ADDRESSES),
    },
  });
}
function must(result, what) {
  if (result.error?.code === "ENOENT") throw Error("Docker is not installed or not on PATH");
  if (result.status !== 0) throw Error(what + " failed. Docker gives the reason above.");
}
export function admin() {
  const s = secrets();
  return new Admin(base, s.KC_PROVISIONER_ID, s.KC_PROVISIONER_SECRET);
}
async function provision(force) {
  const s = secrets();
  const files = realms();
  const stored = users(files);
  await reachable(base);
  const kc = admin();
  console.log("Administrator account:", await administrator(kc, s));
  for (const f of files) {
    const r = await provisionRealm(kc, f, variables, s, stored, force);
    console.log(
      `Realm ${r.realm}: ${r.result}` +
        (r.accounts === undefined ? "" : `, ${r.accounts} synthetic accounts added`),
    );
    for (const [alias, state] of Object.entries(r.providers ?? {}))
      console.log(`  Sign-in with ${alias}: ${state}`);
  }
}
function info() {
  const s = secrets();
  const line = (k, v) => console.log("  " + k.padEnd(30) + v);
  console.log("\nKeycloak administration console");
  line("Dashboard", base + "/admin/");
  line("Username", s.KC_ADMIN_USERNAME);
  line("Password", "pnpm identity:credentials admin --copy");
  for (const { realm, clients } of realms()) {
    console.log("\nRealm " + realm);
    line("In the console", `${base}/admin/master/console/#/${realm}`);
    line("Issuer", `${base}/realms/${realm}`);
    line("Discovery", `${base}/realms/${realm}/.well-known/openid-configuration`);
    line("Clients", clients.map((c) => c.clientId).join(", "));
  }
  console.log("\nLocal mail");
  line("Inbox (Mailpit)", mail);
  console.log("\nSynthetic accounts: pnpm identity:users");
  console.log("Credentials are stored in " + home + " (readable by you only)\n");
}
function listUsers() {
  const stored = users(realms());
  for (const { realm, users: list } of realms()) {
    console.log("\n" + realm);
    for (const u of list)
      console.log(
        "  " +
          u.email.padEnd(40) +
          (stored[realm][u.email].totp ? "second factor  " : "password only  ") +
          u.application_role,
      );
  }
  console.log(
    "\nThe role is the one `pnpm db:seed` gives in AgentForge. Keycloak holds identity only.\n",
  );
}
function account(name) {
  if (name === "admin") {
    const s = secrets();
    return { name: s.KC_ADMIN_USERNAME, password: s.KC_ADMIN_PASSWORD };
  }
  for (const list of Object.values(users(realms()))) if (list[name]) return { name, ...list[name] };
  throw Error("Unknown account. List them with `pnpm identity:users`.");
}
function credentials(args) {
  const [name, ...flags] = args;
  if (!name) throw Error("Usage: identity:credentials <admin|account e-mail> [--copy|--show]");
  const a = account(name);
  if (flags.includes("--copy")) {
    execFileSync(process.platform === "darwin" ? "pbcopy" : "xclip", { input: a.password });
    console.log(`Password for ${a.name} copied to the clipboard.`);
  } else if (flags.includes("--show") && process.stdout.isTTY) {
    console.log("Password: " + a.password);
    if (a.totp) console.log("Authenticator key (Base32): " + base32(a.totp));
  } else
    console.log(
      `Use --copy to copy the password for ${a.name}, or --show in a terminal to display it.`,
    );
}
async function check() {
  const s = secrets();
  const kc = admin();
  let clean = true;
  for (const f of realms()) {
    const d = await drift(kc, f, variables, s);
    clean &&= !d.length;
    console.log(f.realm + ": " + (d.length ? "differs in " + d.join(", ") : "matches its file"));
  }
  if (!clean) throw Error("Run `pnpm identity:provision --force` to restore the reviewed values.");
}
const commands = {
  async start(args) {
    secrets();
    const up = (...options) =>
      must(
        compose([...options, "up", "-d", "--wait", "--wait-timeout", "240"]),
        "Starting the identity stack",
      );
    up();
    // A container whose last start failed, for example because its port was taken, now runs without
    // the network that publishes its ports, and Docker calls it healthy all the same. Compose
    // notices that on running containers only, so it has to look a second time.
    up("--progress", "quiet");
    await provision(args.includes("--force"));
    info();
  },
  provision: (args) => provision(args.includes("--force")),
  stop: () => must(compose(["stop"]), "Stopping"),
  restart() {
    must(compose(["restart"]), "Restarting");
    must(compose(["up", "-d", "--wait", "--no-recreate"]), "Waiting");
    info();
  },
  status() {
    must(compose(["ps", "--all"]), "Reading status");
    const ids = compose(["ps", "-q"], { stdio: "pipe", encoding: "utf8" }).stdout.trim();
    if (ids)
      spawnSync(
        "docker",
        [
          "stats",
          "--no-stream",
          "--format",
          "table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}",
          ...ids.split("\n"),
        ],
        { stdio: "inherit" },
      );
  },
  info,
  users: listUsers,
  check,
  credentials,
  otp([name]) {
    const a = account(name ?? "");
    if (!a.totp) throw Error("This account has no generated authenticator");
    console.log(totp(a.totp) + `  (valid for ${30 - (Math.floor(Date.now() / 1000) % 30)} s)`);
  },
  // Only a link adds somebody's first passkey. On the platform it follows an approval. Nobody has
  // invited the example staff, so on a developer's machine this sends them one.
  async "setup-link"([email]) {
    const [, { realm, users: list }] = realms();
    if (!list.some((u) => u.email === email))
      throw Error("Give the address of an example member of staff, see `pnpm identity:users`");
    const kc = admin();
    const [who] = await kc.get(`/${realm}/users?exact=true&email=${encodeURIComponent(email)}`);
    if (!who) throw Error("This account is gone. `pnpm identity:provision --force` adds it again.");
    const at = `/${realm}/users/${who.id}/execute-actions-email?client_id=forge-admin-console`;
    await kc.put(at, ["webauthn-register"]);
    console.log("A link that adds a passkey is in the local inbox: " + mail);
  },
  providers() {
    const s = secrets();
    for (const alias of ["google", "github"]) {
      const p = providerState(alias, s);
      console.log(alias + ": " + p.state + (p.missing ? ` (${p.missing} is missing)` : ""));
    }
    console.log("Credentials file: " + join(home, "identity.env"));
  },
};
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, ...args] = process.argv.slice(2);
  const command = commands[name];
  if (!command) {
    console.error("Commands: " + Object.keys(commands).join(", "));
    process.exit(2);
  }
  try {
    await command(args);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Failed");
    process.exit(1);
  }
}
