// What only somebody with access to the deployment does: makes the reviewed rules of the platform the ones
// that count, and keeps the list of the programs that may ask. It needs the database password of the tables'
// owner, which no server process has. Exit code 0: done. 1: refused or failed. 2: the call is wrong.
import { parseArgs } from "node:util";
import type { Pool } from "pg";
import table from "@agentforge/contracts/policy/actions.v1.json";
import reviewed from "@agentforge/contracts/policy/bundles/platform-default.v1.json";
import { canonical, loadBundle } from "@agentforge/policy-engine";
import { external, uuid } from "../common/ids";
import { configuration, reason, verify } from "../config/config";
import { current } from "../db/migrate";
import { pool, transaction } from "../db/transaction";
import { program, publicKey } from "./programs";
const usage = `Usage: node dist/policy/owner.main.js
  rules
      Adds the platform's rules of this release and makes them count. Never goes back to older ones.
  program add <name> --key <public key> --actions <action,action> [--for-itself]
      Lets a program ask about these actions. The key is the public half of an Ed25519 key, 32 bytes as
      base64url. --for-itself: it may also act for nobody.
  program end <id>
      From now on every question of this program is refused.
  program list`;
class Wrong extends Error {}
class Failed extends Error {}
const room = { depth: 32, bytes: 1024 * 1024, values: 50_000 };
export async function activate(db: Pool, value: unknown = reviewed) {
  const { bundle, hash } = loadBundle(value);
  if (bundle.scope !== "platform") throw new Failed("These are no rules of the platform");
  const { bundle_id, version } = bundle;
  return transaction(db, async (tx) => {
    await tx.query("LOCK TABLE policy.active_rules IN SHARE ROW EXCLUSIVE MODE");
    const { rows: active } = await tx.query<{ bundle_id: string; version: number; hash: string }>(
      `SELECT v.bundle_id,v.version,v.hash FROM policy.active_rules a
 JOIN policy.rule_versions v ON v.id=a.rule_id WHERE a.tenant_id IS NULL`,
    );
    const [now] = active;
    if (now?.hash === hash) return { bundle_id, version, hash, changed: false };
    if (now && (now.bundle_id !== bundle_id || now.version >= version))
      throw new Failed(
        now.version === version && now.bundle_id === bundle_id
          ? `Version ${version} counts already, with another content. A changed bundle needs a new version`
          : `${now.bundle_id} ${now.version} counts now, and nothing goes back from there`,
      );
    await tx.query(
      `INSERT INTO policy.rule_versions (id,bundle_id,version,hash,bundle) VALUES ($1,$2,$3,$4,$5)
 ON CONFLICT (tenant_id,bundle_id,version) DO NOTHING`,
      [uuid(), bundle_id, version, hash, canonical(value, room)],
    );
    const { rowCount } = await tx.query(
      `INSERT INTO policy.active_rules (tenant_id,rule_id)
 SELECT NULL,id FROM policy.rule_versions
 WHERE tenant_id IS NULL AND bundle_id=$1 AND version=$2 AND hash=$3
 ON CONFLICT (tenant_id) DO UPDATE SET rule_id=excluded.rule_id,activated_at=now()`,
      [bundle_id, version, hash],
    );
    if (rowCount !== 1)
      throw new Failed(`Version ${version} is there already, with another content`);
    return { bundle_id, version, hash, changed: true };
  });
}
export interface NewProgram {
  readonly name: string;
  readonly key: string;
  readonly actions: readonly string[];
  readonly forItself?: boolean;
}
export async function addProgram(db: Pool, { name, key, actions, forItself = false }: NewProgram) {
  const known = Object.entries(table.actions).filter(([, a]) => a.runtime !== null);
  if (!actions.length || actions.some((a) => !known.some(([k]) => k === a)))
    throw new Wrong("--actions names some of " + known.map(([k]) => k).join(", "));
  if (!/^[a-z][a-z0-9-]{1,62}$/.test(name))
    throw new Wrong("A name has small letters, digits and -");
  try {
    if (!/^[\w-]{43}$/.test(key)) throw Error();
    publicKey(key);
  } catch {
    throw new Wrong("--key is no public Ed25519 key of 32 bytes in base64url");
  }
  const id = external("svc");
  const { rowCount } = await db.query(
    `INSERT INTO policy.programs (id,name,public_key,actions,for_itself) VALUES ($1,$2,$3,$4,$5)
 ON CONFLICT DO NOTHING`,
    [id, name, key, [...new Set(actions)], forItself],
  );
  if (!rowCount) throw new Failed("There is a program with this name or this key already");
  return id;
}
export async function endProgram(db: Pool, id: string) {
  if (!program.test(id)) throw new Wrong("A program has an ID that begins with svc_");
  const { rowCount } = await db.query(
    "UPDATE policy.programs SET ended_at=now() WHERE id=$1 AND ended_at IS NULL",
    [id],
  );
  if (!rowCount) throw new Failed("There is no such program, or it has ended already");
}
async function run(db: Pool, [what, ...rest]: string[]) {
  const say = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
  if (!(await current(db))) throw new Failed("Migrations pending");
  if (what === "rules" && !rest.length) return say(await activate(db));
  const [verb, about, ...options] = rest;
  if (what !== "program") throw new Wrong("There is no such command");
  if (verb === "list" && about === undefined) {
    const { rows } = await db.query(
      "SELECT id,name,actions,for_itself,added_at,ended_at FROM policy.programs ORDER BY id",
    );
    return rows.forEach(say);
  }
  if (verb === "end" && about !== undefined && !options.length) return endProgram(db, about);
  if (verb !== "add" || about === undefined) throw new Wrong("There is no such command");
  const { values } = parseArgs({
    args: options,
    options: {
      key: { type: "string" },
      actions: { type: "string" },
      "for-itself": { type: "boolean" },
    },
  });
  const { key = "", actions = "", "for-itself": forItself = false } = values;
  say({ id: await addProgram(db, { name: about, key, actions: actions.split(","), forItself }) });
}
async function main() {
  verify(process.env, "migrate");
  const config = configuration(process.env, "owner");
  const db = pool({ db: { ...config.db, connectionTimeoutMillis: 30000 } });
  try {
    await run(db, process.argv.slice(2));
  } finally {
    await db.end();
  }
}
if (require.main === module)
  void main().catch((e: unknown) => {
    const { code = "" } = e as { code?: string };
    const wrong = e instanceof Wrong || code.startsWith("ERR_PARSE_ARGS");
    console.error(
      e instanceof Failed || wrong ? (e as Error).message : reason(e, "It did not work"),
    );
    if (wrong) console.error("\n" + usage);
    process.exitCode = wrong ? 2 : 1;
  });
