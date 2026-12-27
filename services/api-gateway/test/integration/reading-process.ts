// Test-only child: the customer API in a process of its own, with one person asking one question. The
// parent kills it in the middle.
import { createPrivateKey } from "node:crypto";
import { createApp } from "../../src/app.module";
import type { Principal } from "../../src/common/auth";
import { signer } from "../../src/vault/keys";
import { EvidenceVault } from "../../src/vault/client";
import { authenticator } from "../fixtures";
import { cfg, id, quiet } from "./setup";
export interface Reading {
  readonly program: string;
  readonly socket: string;
  readonly vault: string;
  readonly service: string;
  readonly key: string;
  readonly principal: Principal;
  readonly url: string;
}
async function read({ program, socket, vault, service, key, principal, url }: Reading) {
  const app = await createApp(cfg, id, {
    auth: authenticator(process.env, new Map([["reader", principal]])),
    evidence: { program, socket, vault, signer: signer(service, createPrivateKey(key)) },
    log: quiet,
  });
  await app.init();
  await app.get(EvidenceVault).look();
  const headers = { authorization: "Bearer reader" };
  const { statusCode } = await app.inject({ method: "GET", url, headers });
  process.send!(statusCode);
}
if (process.env.NODE_ENV !== "test" || !process.send) throw Error("Test child only");
process.once("message", (reading: Reading) => void read(reading));
