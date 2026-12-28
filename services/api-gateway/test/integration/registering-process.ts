// Test-only child: the part of the relay process that tells the evidence store about the cases. The
// parent kills it in the middle.
import { createPrivateKey } from "node:crypto";
import { pool } from "../../src/db/transaction";
import { EvidenceVault } from "../../src/vault/client";
import { signer } from "../../src/vault/keys";
import { Registrations } from "../../src/vault/registrations";
import { move } from "./database";
import { quiet, worker } from "./setup";
export interface Registering {
  readonly database: string;
  readonly program: string;
  readonly socket: string;
  readonly vault: string;
  readonly service: string;
  readonly key: string;
}
async function register({ database, program, socket, vault, service, key }: Registering) {
  move(database);
  const signs = signer(service, createPrivateKey(key)),
    store = new EvidenceVault({ program, socket, vault, signer: signs }, quiet);
  await store.look();
  await new Registrations(pool(worker), worker, store, service, quiet).step();
  process.send!("done");
}
if (process.env.NODE_ENV !== "test" || !process.send) throw Error("Test child only");
process.once("message", (registering: Registering) => void register(registering));
