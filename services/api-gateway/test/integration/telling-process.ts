// Test-only child: one process that tells the evidence store something on its own behalf, the relay about
// the scopes of the cases or the customer API about an access. The parent kills it in the middle.
import { createPrivateKey } from "node:crypto";
import { pool } from "../../src/db/transaction";
import { Statements } from "../../src/modules/evidence/statements";
import { EvidenceVault } from "../../src/vault/client";
import { signer } from "../../src/vault/keys";
import { Registrations } from "../../src/vault/registrations";
import { move } from "./database";
import { cfg, quiet, worker } from "./setup";
export interface Telling {
  readonly what: "scopes" | "statements";
  readonly database: string;
  readonly program: string;
  readonly socket: string;
  readonly vault: string;
  readonly service: string;
  readonly key: string;
}
async function tell({ what, database, program, socket, vault, service, key }: Telling) {
  move(database);
  const signs = signer(service, createPrivateKey(key)),
    store = new EvidenceVault({ program, socket, vault, signer: signs }, quiet);
  await store.look();
  if (what === "scopes")
    await new Registrations(pool(worker), worker, store, service, quiet).step();
  else await new Statements(pool(cfg), cfg, store, service, quiet).tell();
  process.send!("done");
}
if (process.env.NODE_ENV !== "test" || !process.send) throw Error("Test child only");
process.once("message", (telling: Telling) => void tell(telling));
