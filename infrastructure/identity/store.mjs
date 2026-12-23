// Local development credentials for the identity stack. They live outside the repository, in a
// directory only this user can read, so `git clean` or a second worktree cannot lose or copy them.
import {
  generateKeyPairSync,
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  randomInt,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Everything a development machine keeps that belongs to no checkout.
export const place = process.env.AGENTFORGE_DEV_HOME ?? join(homedir(), ".agentforge");
export const home = join(place, "identity");
const envFile = join(home, "identity.env");
const usersFile = join(home, "users.json");

const random = () => randomBytes(32).toString("base64url");
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export function password(length = 24) {
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}
export const signingKey = () =>
  generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64url");

// Every value here is generated locally, except the last five. Those start empty and are the owner's
// to fill in. An empty pair of provider credentials keeps that sign-in method disabled.
const generated = {
  KC_DB_PASSWORD: random,
  KC_PROVISIONER_ID: () => "agentforge-provisioner",
  KC_PROVISIONER_SECRET: random,
  KC_ADMIN_USERNAME: () => "agentforge-admin",
  KC_ADMIN_PASSWORD: () => password(28),
  OIDC_CLIENT_KEY: signingKey,
  OIDC_API_KEY: signingKey,
  OIDC_REGISTRAR_KEY: signingKey,
  STAFF_OIDC_CLIENT_KEY: signingKey,
  STAFF_OIDC_API_KEY: signingKey,
  OIDC_OPERATOR_KEY: signingKey,
  STAFF_OIDC_OPERATOR_KEY: signingKey,
  DEV_SERVICE_KEY: signingKey,
  DEV_PROVISIONER_KEY: signingKey,
  KC_GOOGLE_CLIENT_ID: () => "",
  KC_GOOGLE_CLIENT_SECRET: () => "",
  KC_GITHUB_CLIENT_ID: () => "",
  KC_GITHUB_CLIENT_SECRET: () => "",
  DEV_MAIL_ADDRESSES: () => "",
};
export function parse(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function write(file, text) {
  const next = file + "." + process.pid;
  writeFileSync(next, text, { mode: 0o600, flag: "wx" });
  renameSync(next, file);
  chmodSync(file, 0o600);
}
// Adds what is missing and never replaces a value that exists.
export function secrets() {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  chmodSync(home, 0o700);
  const text = existsSync(envFile)
    ? readFileSync(envFile, "utf8")
    : "# Local development credentials for the AgentForge identity stack. Never commit or share.\n";
  const values = parse(text);
  const missing = Object.keys(generated).filter((k) => !(k in values));
  if (missing.length) {
    for (const k of missing) values[k] = generated[k]();
    write(
      envFile,
      text.replace(/\n*$/, "\n") + missing.map((k) => k + "=" + values[k] + "\n").join(""),
    );
  }
  return values;
}
export function users(realms) {
  const known = existsSync(usersFile) ? JSON.parse(readFileSync(usersFile, "utf8")) : {};
  let changed = false;
  for (const { realm, users: list } of realms) {
    known[realm] ??= {};
    for (const u of list) {
      if (known[realm][u.email]) continue;
      known[realm][u.email] = {
        password: password(),
        // Keycloak uses the text itself as the key, so it is stored as text and shown as Base32.
        ...(u.mfa ? { totp: password(20) } : {}),
      };
      changed = true;
    }
  }
  if (changed) write(usersFile, JSON.stringify(known, null, 2) + "\n");
  return known;
}
export function publicJwk(pkcs8) {
  const { kty, crv, x, y } = createPublicKey(
    createPrivateKey({ key: Buffer.from(pkcs8, "base64url"), format: "der", type: "pkcs8" }),
  ).export({ format: "jwk" });
  // RFC 7638 thumbprint: the members in lexicographic order, without whitespace.
  const kid = createHash("sha256").update(JSON.stringify({ crv, kty, x, y })).digest("base64url");
  return { kty, crv, x, y, kid, use: "sig", alg: "ES256" };
}
