// Every statement that a test makes the gateway run has to find its rows through an index. A small
// database hides a missing one, because reading a small table whole is cheaper. So the planner is
// asked as if the tables were large, and what still reads a whole table has no index to use.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { Client, type Pool, type PoolClient } from "pg";
import { transaction } from "../../src/db/transaction";
interface Statement {
  readonly text: string;
  readonly values: unknown[];
  readonly user: string;
}
interface Node {
  readonly "Node Type": string;
  readonly Schema?: string;
  readonly "Relation Name"?: string;
  readonly "Index Name"?: string;
  readonly "Index Cond"?: string;
  readonly Filter?: string;
  readonly Plans?: readonly Node[];
}
// Read whole on purpose: the readiness check compares the complete history of migrations.
const whole = new Set(["control.migrations"]);
// So does what counts everything for the overview of the platform. It says so itself.
const census = /^\s*SELECT \/\* census \*\//;
// The process of each role, by the schema that its tables are in when a statement does not say so.
const paths: Readonly<Record<string, string>> = {
  af_app: "control",
  af_relay: "control",
  af_admin: "platform",
  af_policy: "control",
};
const seen = new Map<string, Statement>(),
  report = new Set<string>(),
  ours = new WeakSet<object>();
const plain = Client.prototype.query as unknown as (this: Client, ...args: unknown[]) => unknown;
Client.prototype.query = function (this: Client, ...args: unknown[]) {
  const [text, values = []] = args as [unknown, unknown[]?];
  if (
    !ours.has(this) &&
    typeof text === "string" &&
    /^\s*(SELECT|WITH|INSERT|UPDATE|DELETE)/.test(text) &&
    !census.test(text)
  ) {
    // A parameter that is null switches its condition off, which is another plan.
    const key = text + values.map((v) => (v === null || v === undefined ? "-" : "+")).join("");
    if (!seen.has(key)) seen.set(key, { text, values, user: this.user ?? "" });
  }
  return plain.apply(this, args);
} as unknown as typeof Client.prototype.query;
// Statements of the tests themselves do not count.
export const uncounted = (db: Pool) => db.on("connect", (client) => void ours.add(client));
interface Read {
  // With its schema: both have a table for sessions.
  readonly table: string;
  readonly index: string | undefined;
  readonly condition: string | undefined;
  // The first or the last entries of an index, and nothing after them.
  readonly ends: boolean;
}
// How each table is reached. A bitmap scan names its condition further down, without the table.
function* reads(node: Node, from?: string, limited = false): Generator<Read> {
  const { "Node Type": type, "Index Cond": condition, "Index Name": name, Schema: schema } = node;
  const table = node["Relation Name"] ? schema + "." + node["Relation Name"] : from;
  const index = name && table && table.split(".")[0] + "." + name;
  const ends = limited && !!index && !node.Filter;
  if (table && /Scan/.test(type) && type !== "Bitmap Heap Scan")
    yield { table, index, condition, ends };
  for (const next of node.Plans ?? [])
    yield* reads(next, type.startsWith("Bitmap") ? table : undefined, type === "Limit");
}
// A condition names the table before each column, and the definition of an index does not.
const plainly = (condition = "") => condition.replace(/\b\w+\.(?=\w)/g, "");
// How the statement would be run by its own role. An index that it reads whole is hidden from the
// planner and the question asked again. What is left is a lookup, or no index at all.
async function explain(tx: PoolClient, { text, values, user }: Statement, first: Indexes) {
  await tx.query("SAVEPOINT explained");
  try {
    for (;;) {
      await tx.query("SELECT set_config('role',$1,true),set_config('search_path',$2,true)", [
        user,
        paths[user],
      ]);
      const { rows } = await tx.query<{ "QUERY PLAN": { Plan: Node }[] }>(
        "EXPLAIN (FORMAT JSON,VERBOSE) " + text,
        values,
      );
      await tx.query("RESET ROLE");
      const found = [...reads(rows[0]!["QUERY PLAN"][0]!.Plan)].map((r) => ({
        ...r,
        // A condition on a later column alone still walks through the whole index.
        selective: r.ends || (!!r.index && plainly(r.condition).includes(first.get(r.index)!)),
      }));
      const useless = found.flatMap((r) => (r.selective || !r.index ? [] : [r.index]));
      if (!useless.length) return found;
      await tx.query(
        `UPDATE pg_index SET indisvalid=false FROM pg_class c
 WHERE c.oid=indexrelid AND c.relnamespace::regnamespace||'.'||c.relname=ANY($1)`,
        [useless],
      );
    }
  } finally {
    await tx.query("ROLLBACK TO SAVEPOINT explained");
  }
}
type Indexes = ReadonlyMap<string, string>;
// Explains what has run since the last time. It takes the administrator of the server to do so. The
// report stays in coverage/ for whoever wants to read the plans.
export async function indexed(administrator: Pool) {
  const statements = [...seen.values()].filter((s) => s.user in paths);
  seen.clear();
  const missing: string[] = [];
  await transaction(administrator, async (tx) => {
    // Two suites that hide the same indexes would block each other, so one waits for the other, however
    // long that takes on a busy machine.
    await tx.query("SET LOCAL statement_timeout=0");
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('explain'))");
    // PostgreSQL gathers statistics on its own and writes both catalogs below in the other order, so
    // the two could wait for each other. It stays away from a table that is locked like this. What the
    // other suites read and write goes on.
    const { rows: tables } = await tx.query<{ name: string }>(
      `SELECT oid::regclass::text AS name FROM pg_class
 WHERE relkind='r' AND relnamespace=ANY('{control,platform,policy}'::regnamespace[]) ORDER BY oid`,
    );
    await tx.query(
      `LOCK TABLE ${tables.map((t) => t.name).join(",")} IN SHARE UPDATE EXCLUSIVE MODE`,
    );
    await tx.query("SAVEPOINT large");
    // The other joins read one side from end to end, which says nothing about a lookup.
    for (const way of ["seqscan", "mergejoin", "hashjoin"])
      await tx.query("SELECT set_config($1,'off',true)", ["enable_" + way]);
    // The planner believes that every table has a million rows and knows nothing else about it. It
    // counts the pages itself and multiplies, so they have to be right. Then it does not matter what
    // the tests have stored and when statistics were gathered.
    await tx.query(
      `UPDATE pg_class SET (reltuples,relpages)=
 (SELECT CASE WHEN pages>0 THEN 1e6 ELSE -1 END,pages
  FROM (SELECT pg_relation_size(pg_class.oid)/current_setting('block_size')::int AS pages) s)
 WHERE relkind='r' AND relnamespace=ANY('{control,platform,policy}'::regnamespace[])`,
    );
    await tx.query(
      `DELETE FROM pg_statistic USING pg_class c
 WHERE c.oid=starelid AND c.relnamespace=ANY('{control,platform,policy}'::regnamespace[])`,
    );
    const { rows } = await tx.query<{ name: string; first: string }>(
      `SELECT c.relnamespace::regnamespace||'.'||c.relname AS name,
 pg_get_indexdef(i.indexrelid,1,true) AS first FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
 WHERE c.relnamespace=ANY('{control,platform,policy}'::regnamespace[])`,
    );
    const first = new Map(rows.map((r) => [r.name, r.first]));
    for (const s of statements) {
      const lines = (await explain(tx, s, first)).map(({ table, index, condition, selective }) => {
        if (!selective && !whole.has(table)) missing.push(table + " in " + s.text);
        return `--   ${table}: ${selective ? index + " " + (condition ?? "in order") : "whole table"}`;
      });
      report.add(s.text + "\n" + lines.join("\n") + "\n");
    }
    await tx.query("ROLLBACK TO SAVEPOINT large");
  });
  mkdirSync("coverage/plans", { recursive: true });
  // Named after the folder too: two suites are called mail.
  const suite = process.argv[1]!.split("/").slice(-2).join("-");
  writeFileSync(
    `coverage/plans/${suite.replace(/(\.test)?\.js$/, "")}.sql`,
    [...report].join("\n"),
  );
  assert.deepEqual(missing, [], "These statements have no index to use");
}
