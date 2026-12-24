// The two ceremonies on the command line: the first owner of a platform, and the recovery of a lost one.
// They need the database password of the tables' owner, which no server process has. What a script may
// want to read goes to standard output, everything else to standard error. Exit code 0: done. 1: refused
// or failed. 2: the call is wrong.
import { createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Vault } from "../common/crypto";
import { Problem } from "../common/errors/problem";
import { logger } from "../common/logging";
import { external } from "../common/ids";
import { ceremonies, configuration, reason as sentence, verify } from "../config/config";
import { current } from "../db/migrate";
import { pool } from "../db/transaction";
import { Cancelled, Expired } from "../identity/provider";
import { Mailer } from "../mail/queue";
import { isRole, roles as catalogue } from "./authz/engine";
import { Bootstrap } from "./ceremony/bootstrap";
import { Ceremony, Refusal } from "./ceremony/ceremony";
import { prover, Unproven } from "./ceremony/proof";
import { Recoveries } from "./ceremony/recovery";
import { fingerprint, sign } from "./ceremony/request";
import { Messages } from "./mail";
import { outcomes, stateOf, type Outcome } from "./recovery/handlers";
import { titleOf } from "./staff/people";
const usage = `Usage:
  pnpm admin:bootstrap prepare --person <address> --reason <text> [--roles <role,role>] [--dry-run]
      Creates the token for the first owner, who signs in with this address. Nobody else can use it.
      --roles adds roles that a sole founder needs.
  pnpm admin:bootstrap complete [--dry-run]
      Asks for the token and for the passkey of the first owner, and appoints them.

  pnpm admin:recovery key <file>
      Creates a recovery key. Do this away from the platform and keep the file there.
  pnpm admin:recovery sign --key <file> --issuer <url> --outcome <outcome>
      --person <address> --reason <text> [--replaces <address>] [--hours <1-168>]
      Signs a request for a recovery, away from the platform. The outcomes:
      owner            The person becomes an owner. --replaces suspends the lost account of a former one.
      operations       There is an owner, but nobody can propose an appointment any more. The person
                       becomes a super administrator for a limited time.
      single_operator  This owner may decide alone again.
  pnpm admin:recovery request <file> [--dry-run]
      Begins a recovery with such a request. The waiting period starts now.
  pnpm admin:recovery complete [--dry-run]
      Completes it after the waiting period.
  pnpm admin:recovery cancel --reason <text> [--dry-run]
      Stops it. An owner can do the same in the console.
  pnpm admin:recovery status

  --dry-run tries everything and changes nothing.`;
class Wrong extends Error {}
class Failed extends Error {}
const say = (text: string) => process.stderr.write(text + "\n");
const answer = (text: string) => process.stdout.write(text + "\n");
// pnpm changes the directory. The caller means the one they are in.
const at = (file: string) => resolve(process.env.INIT_CWD ?? process.cwd(), file);
// One line that nobody can read over a shoulder. What is piped in is taken as it is.
async function hidden(question: string) {
  const { stdin } = process;
  let text = "";
  if (!stdin.isTTY) {
    for await (const part of stdin) text += String(part);
    return text.split(/\r?\n/)[0]!.trim();
  }
  process.stderr.write(question);
  stdin.setRawMode(true);
  try {
    for await (const part of stdin)
      for (const key of String(part)) {
        if (key === "\r" || key === "\n") return text.trim();
        if (key === "\u0003" || key === "\u0004") throw new Failed("Stopped");
        text = key === "\u007f" ? text.slice(0, -1) : text + key;
      }
    return text.trim();
  } finally {
    stdin.setRawMode(false);
    process.stderr.write("\n");
  }
}
const options = {
  roles: { type: "string" },
  reason: { type: "string" },
  key: { type: "string" },
  issuer: { type: "string" },
  outcome: { type: "string" },
  person: { type: "string" },
  replaces: { type: "string" },
  hours: { type: "string" },
  "dry-run": { type: "boolean" },
} as const;
function read(args: string[]) {
  try {
    return parseArgs({ args, options, allowPositionals: true });
  } catch (e) {
    throw new Wrong((e as Error).message);
  }
}
type Given = ReturnType<typeof read>["values"];
function wanted(given: Given, name: Exclude<keyof Given, "dry-run">) {
  const value = given[name]?.trim();
  if (!value) throw new Wrong("--" + name + " is missing");
  return value;
}
function why(given: Given) {
  const text = wanted(given, "reason");
  if (text.length < 12 || text.length > 500) throw new Wrong("A reason has 12 to 500 characters");
  return text;
}
// Everything that touches the platform.
async function connected<T>(
  name: "bootstrap" | "recovery",
  fn: (parts: {
    readonly id: ReturnType<typeof ceremonies>;
    readonly ceremony: Ceremony;
    readonly prove: ReturnType<typeof prover>;
  }) => Promise<T>,
) {
  verify(process.env, "migrate");
  const id = ceremonies(process.env);
  const db = pool(configuration(process.env, "owner"));
  try {
    if (!(await current(db))) throw new Failed("The database has not got every migration");
    const vault = new Vault(id.mailSecrets);
    const messages = new Messages(new Mailer(vault, id.webOrigin));
    const prove = prover(id, logger(process.stderr), ({ address, code, minutes }) => {
      say("\nOpen this address in a browser and sign in with your passkey or security key:");
      say("  " + address);
      say(`The page has to show the code ${code}. You have ${minutes} minutes.\n`);
    });
    return await fn({ id, ceremony: new Ceremony(name, db, id.issuer, messages, vault), prove });
  } finally {
    await db.end();
  }
}
const titles = (roles: readonly string[]) => roles.map(titleOf).join(", ");
const rehearsed = "Nothing was changed: this was a dry run.";
function bootstrap(step: string, given: Given) {
  const dry = given["dry-run"] ?? false;
  if (step === "prepare" || (!step && dry)) {
    const person = step ? wanted(given, "person") : "somebody@example.invalid";
    if (!/^[^\s@]+@[^\s@]+$/.test(person) || person.length > 254)
      throw new Wrong("--person is the address with which the first owner signs in");
    const reason = step ? why(given) : "Dry run of the bootstrap";
    const roles = given.roles?.split(",").map((r) => r.trim()) ?? [];
    for (const r of roles) if (!isRole(r)) throw new Wrong("The roles are " + catalogue.join(", "));
    return connected("bootstrap", async ({ id, ceremony }) => {
      const made = await new Bootstrap(ceremony, id.token).prepare(person, roles, reason, dry);
      say(
        `Whoever signs in as ${person} and completes the bootstrap becomes: ${titles(made.roles)}`,
      );
      if (dry) return say(rehearsed);
      say(`The token works once and until ${made.expires.toISOString()}:`);
      answer(made.token);
      say("Next: pnpm admin:bootstrap complete");
    });
  }
  if (step !== "complete") throw new Wrong("What to do: prepare or complete");
  return connected("bootstrap", async ({ id, ceremony, prove }) => {
    const secret = await hidden("Token of the bootstrap: ");
    const { person, roles } = await new Bootstrap(ceremony, id.token).complete(secret, prove, dry);
    say(`${person.name ?? person.email} (${external("stf", person.id)}) holds: ${titles(roles)}`);
    say(dry ? rehearsed : "They sign in to the console now.");
  });
}
async function key(file: string | undefined) {
  if (!file) throw new Wrong("Name the file for the new key");
  const passphrase = await hidden("Passphrase for the key file (empty: none): ");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({
    type: "pkcs8",
    format: "pem",
    ...(passphrase ? { cipher: "aes-256-cbc", passphrase } : {}),
  });
  try {
    // Never over another key.
    writeFileSync(at(file), pem, { mode: 0o600, flag: "wx" });
  } catch (e) {
    throw new Failed("Cannot write the file: " + ((e as { code?: string }).code ?? "unknown"));
  }
  say(`The key is in ${at(file)}. It never belongs on a machine of the platform.`);
  say("The platform needs only its public half:");
  answer(
    "RECOVERY_ANCHOR=" + publicKey.export({ type: "spki", format: "der" }).toString("base64url"),
  );
}
async function privateKey(file: string): Promise<KeyObject> {
  let pem: string;
  try {
    pem = readFileSync(at(file), "utf8");
  } catch {
    throw new Failed("Cannot read the file of the key");
  }
  const passphrase = pem.includes("ENCRYPTED") ? await hidden("Passphrase of the key file: ") : "";
  try {
    const found = createPrivateKey({ key: pem, ...(passphrase ? { passphrase } : {}) });
    if (found.asymmetricKeyType === "ed25519") return found;
  } catch {
    // Said below, without repeating anything of the file.
  }
  throw new Failed("This is no recovery key, or the passphrase is wrong");
}
async function signed(given: Given) {
  const outcome = wanted(given, "outcome") as Outcome;
  if (!outcomes.includes(outcome)) throw new Wrong("--outcome is one of " + outcomes.join(", "));
  const asked = {
    outcome,
    issuer: wanted(given, "issuer"),
    person: wanted(given, "person"),
    replaces: given.replaces?.trim() || null,
    reason: why(given),
  } as const;
  if (asked.replaces && outcome !== "owner")
    throw new Wrong("--replaces goes with --outcome owner");
  const hours = Number(given.hours ?? 24);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new Wrong("--hours is 1 to 168");
  const by = await privateKey(wanted(given, "key"));
  answer(
    await sign(by, asked, { hours }).catch((e: Error) => Promise.reject(new Wrong(e.message))),
  );
  say(`Signed with ${fingerprint(by)}. The request can be used for ${hours} hours, once.`);
}
function recovery(step: string, file: string | undefined, given: Given) {
  const dry = given["dry-run"] ?? false;
  if (step === "key") return key(file);
  if (step === "sign") return signed(given);
  if (!["request", "complete", "cancel", "status"].includes(step))
    throw new Wrong("What to do: key, sign, request, complete, cancel or status");
  if (step === "request" && !file) throw new Wrong("Name the file with the signed request");
  const reason = step === "cancel" ? why(given) : "";
  return connected("recovery", async ({ id, ceremony, prove }) => {
    const recoveries = new Recoveries(ceremony, id);
    if (!dry) await recoveries.adopt();
    if (step === "status") {
      const r = await recoveries.current();
      if (!r) return say("No recovery is under way.");
      const id = external("rcv", r.id);
      say(`${id} (${r.outcome}): ${stateOf(r, new Date())}, for ${external("stf", r.user_id)}`);
      say(
        `It can be completed from ${r.effective_at.toISOString()} to ${r.lapses_at.toISOString()}`,
      );
      return;
    }
    if (step === "cancel") {
      const { id } = await recoveries.cancel(reason, dry);
      return say(dry ? rehearsed : `${id} is stopped. Another one needs another signature.`);
    }
    if (step === "request") {
      let text: string;
      try {
        text = readFileSync(at(file!), "utf8");
      } catch {
        throw new Failed("Cannot read the file with the request");
      }
      const r = await recoveries.request(text, prove, dry);
      if (dry) return say(rehearsed);
      say(`${r.id}: the staff and the registered contacts are told now.`);
      say("Until it is completed, every owner can stop it in the console, and anybody here with:");
      say("  pnpm admin:recovery cancel --reason <text>");
      say(`Complete it between ${r.effective.toISOString()} and ${r.lapses.toISOString()}:`);
      return say("  pnpm admin:recovery complete");
    }
    const r = await recoveries.complete(prove, dry);
    const who = `${r.person.name ?? r.person.email} (${external("stf", r.person.id)})`;
    if (r.role) say(`${who} is ${titleOf(r.role)}.`);
    else say(`${who} may decide alone again about: ${r.actions.join(", ")}`);
    if (r.expires)
      say(`The role ends at ${r.expires.toISOString()}. Appoint somebody else before that.`);
    if (dry) say(rehearsed);
  });
}
async function main() {
  const { values, positionals } = read(process.argv.slice(2).filter((a) => a !== "--"));
  const [name, step = "", file, more] = positionals;
  if (more !== undefined) throw new Wrong("Too many arguments");
  if (name === "bootstrap" && file === undefined) return bootstrap(step, values);
  if (name === "recovery") return recovery(step, file, values);
  throw new Wrong("Name the ceremony: bootstrap or recovery");
}
// Says what went wrong without repeating anything that was typed or read.
function explain(e: unknown) {
  if (e instanceof Refusal) return `Refused: ${e.message} (${e.code})`;
  if (e instanceof Failed || e instanceof Unproven) return e.message;
  if (e instanceof Cancelled) return "The sign-in was refused in the browser.";
  if (e instanceof Expired) return "Nobody signed in in time.";
  if (e instanceof Problem && e.code === "auth.unauthenticated")
    return "What the identity provider answered cannot be verified.";
  if (e instanceof Problem) return "The database or the identity provider does not answer.";
  const { code } = e as { code?: unknown };
  const known = typeof code === "string" && /^[A-Z0-9_]{5,20}$/.test(code) ? ` (${code})` : "";
  return sentence(e, `The ceremony failed${known}. See what is there before the next attempt.`);
}
if (require.main === module)
  void main().catch((e: unknown) => {
    if (e instanceof Wrong) {
      say(e.message + "\n\n" + usage);
      process.exitCode = 2;
      return;
    }
    say(explain(e));
    process.exitCode = 1;
  });
