// Two ways to lose an answer of the evidence store: whoever asked is gone, or their database is.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { uuid } from "../../src/common/ids";
import type { Config } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import type { Connection } from "../../src/vault/client";
import { waitFor, type Setup } from "./setup";
import type { Telling } from "./telling-process";
// Another process asks the store and is ended the hard way while the store is at work.
export async function killed(
  t: TestContext,
  what: Telling["what"],
  database: string,
  { signer, ...rest }: Connection,
  arrived: () => boolean,
) {
  const child = fork(join(__dirname, "telling-process.js"), { stdio: "inherit" });
  t.after(() => void child.kill("SIGKILL"));
  const done: unknown[] = [];
  child.on("message", (m) => done.push(m));
  const key = signer.key.export({ format: "pem", type: "pkcs8" }) as string,
    telling: Telling = { what, database, ...rest, service: signer.service, key };
  child.send(telling);
  await waitFor(async () => arrived(), 20000);
  const end = once(child, "exit");
  child.kill("SIGKILL");
  assert.deepEqual(await end, [null, "SIGKILL"]);
  assert.deepEqual(done, []);
}
// A database that goes away and comes back, for whoever uses these connections and for nobody else.
export function leaving(config: Pick<Config, "db">, beyond: Setup["beyond"]) {
  const name = "leaving_" + uuid(),
    db = pool({ db: Object.assign({ application_name: name }, config.db) }),
    { port } = db.options;
  return {
    db,
    async away() {
      // Nobody listens there.
      db.options.port = 1;
      await beyond(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1",
        [name],
      );
    },
    back: () => void (db.options.port = port),
  };
}
