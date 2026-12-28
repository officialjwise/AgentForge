// Makes the two keys with which the control plane signs requests to a development vault: one for the
// customer API and one for the relay process, so that the vault's records show which of them asked. It
// runs on a workstation, writes outside of the repository and replaces nothing. What it prints is public.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { external } from "../common/ids";
import { openKey, raw, signer } from "./keys";
import { utc } from "./request";
class Stop extends Error {}
// A service key record of the evidence contract, version 1.
function record(service_id: string, key_id: string, public_key: string) {
  return {
    service_key_record_version: "1",
    key_id,
    alg: "ed25519",
    public_key,
    purpose: "access_request_signing",
    service_id,
    valid_from_utc: utc(Date.now()),
    valid_until_utc: null,
    revocation: null,
    // A vault that was not told to accept such keys refuses it.
    test_only: true,
  };
}
type Service = ReturnType<typeof record>;
function make(key: string, about: string): Service {
  const { privateKey } = generateKeyPairSync("ed25519");
  const mine = signer(external("svc"), privateKey);
  const made = record(mine.service, mine.id, raw(privateKey).toString("base64url"));
  const only = { mode: 0o600, flag: "wx" } as const;
  writeFileSync(key, privateKey.export({ format: "pem", type: "pkcs8" }), only);
  writeFileSync(about, JSON.stringify(made, undefined, 2) + "\n", only);
  return made;
}
function kept(key: string, about: string): Service {
  const known = JSON.parse(readFileSync(about, "utf8")) as Service;
  if (openKey(known.service_id, key).id !== known.key_id)
    throw new Stop(`${about} describes another key than ${key}`);
  return known;
}
function repository() {
  for (let at = __dirname; at !== dirname(at); at = dirname(at))
    if (existsSync(join(at, "pnpm-workspace.yaml"))) return at;
  throw new Stop("This is not the repository");
}
function main(args: readonly string[]) {
  const [flag, given, ...rest] = args;
  if (
    rest.length ||
    (flag !== undefined && (flag !== "--directory" || !given || !isAbsolute(given)))
  )
    throw new Stop("Usage: evidence:keys [--directory ABSOLUTE_PATH]");
  const directory = given ?? join(homedir(), ".agentforge", "evidence");
  const inside = relative(repository(), directory);
  if (!inside.startsWith("..") && !isAbsolute(inside))
    throw new Stop("A private key does not belong into the repository");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const at = lstatSync(directory);
  if (!at.isDirectory() || at.mode & 0o077)
    throw new Stop(`Others can read ${directory}. Nothing was made`);
  for (const [name, title] of [
    ["api", "Customer API"],
    ["relay", "Relay"],
  ] as const) {
    const key = join(directory, name + ".pem"),
      about = join(directory, name + ".public.json");
    const there = [key, about].filter((f) => existsSync(f));
    if (there.length === 1)
      throw new Stop(`There is only ${there[0]}. Look at it, and remove it if it is worthless`);
    const service = there.length ? kept(key, about) : make(key, about);
    console.log(`${title}: ${there.length ? "kept" : "made"} ${key}`);
    console.log(JSON.stringify(service));
    const variable = name === "api" ? "EVIDENCE_" : "EVIDENCE_RELAY_";
    console.log(`${variable}SERVICE_ID=${service.service_id}\n${variable}KEY_FILE=${key}`);
  }
}
try {
  main(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Stop ? e.message : "The keys could not be made or read");
  process.exitCode = 1;
}
