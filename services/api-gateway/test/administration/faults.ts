// What a database does to a process at the worst moment, and a place for what must never happen.
import assert from "node:assert/strict";
import type { Pool, PoolClient } from "pg";
type Query = (text: string, values?: unknown[]) => Promise<{ command: string }>;
const lost = () => Object.assign(Error("Connection terminated unexpectedly"), { code: "08006" });
// A pool whose connection is lost at one statement, counted over everything that it runs: before the
// database sees it, or after it was carried out and before the answer arrives. A COMMIT is one of them.
export function failing(db: Pool, at: number, when: "before" | "after") {
  let count = 0;
  const failed: string[] = [];
  const run = (query: Query) => async (text: string, values?: unknown[]) => {
    const mine = ++count === at;
    if (mine) failed.push(text);
    if (mine && when === "before") throw lost();
    const result = await query(text, values);
    if (mine) throw lost();
    return result;
  };
  const wrapped = {
    query: run((text, values) => db.query(text, values)),
    async connect() {
      const client = await db.connect();
      return {
        query: run((text, values) => client.query(text, values)),
        release: (broken?: boolean) => client.release(broken),
      };
    },
  };
  return {
    db: wrapped as unknown as Pool,
    // The statement that failed, or undefined when there were fewer.
    get failed() {
      return failed[0];
    },
  };
}
// Everything inside happens in one transaction of the server's administrator, which is taken back at the
// end. So a trail can be changed and cut here, and the real one never is. The pool that the function gets
// works in the same transaction with the rights of the relay process.
export async function pretend(
  root: Pool,
  fn: (administrator: PoolClient, relay: Pool) => Promise<void>,
) {
  const client = await root.connect();
  const query: Query = async (text, values) => {
    if (text === "BEGIN") {
      await client.query("SAVEPOINT work");
      return client.query("SET LOCAL ROLE af_relay");
    }
    if (text === "ROLLBACK") return client.query("ROLLBACK TO SAVEPOINT work");
    if (text !== "COMMIT") return client.query(text, values);
    await client.query("RESET ROLE");
    // What a transaction may see ends with it.
    await client.query(
      "SELECT set_config('app.tenant_id','',true),set_config('app.actor_id','',true)",
    );
    await client.query("RELEASE SAVEPOINT work");
    return { command: "COMMIT" };
  };
  const relay = {
    async query(text: string, values?: unknown[]) {
      await query("BEGIN");
      const result = await query(text, values);
      await query("COMMIT");
      return result;
    },
    connect: () => Promise.resolve({ query, release: () => undefined }),
  } as unknown as Pool;
  try {
    await client.query("BEGIN");
    // The rules that make an entry final hold for everybody but this.
    await client.query("SET LOCAL session_replication_role=replica");
    await fn(client, relay);
  } finally {
    const { command } = await client.query("ROLLBACK");
    client.release();
    assert.equal(command, "ROLLBACK");
  }
}
