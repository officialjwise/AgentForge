// Builds the sign-in machinery of one realm. The customer API makes one, and the administration
// process makes its own, so the two share code and nothing else.
import type { Logger } from "pino";
import type { Pool } from "pg";
import type { Vault } from "../common/crypto";
import type { Retry } from "../db/transaction";
import { KeySet } from "./keys";
import { Login } from "./login";
import { Online } from "./online";
import { Provider } from "./provider";
import type { Realm } from "./realm";
import { Sessions, type Observer } from "./sessions";
import { Tokens } from "./tokens";
export interface Parts {
  readonly db: Pool;
  readonly retry: Retry;
  readonly vault: Vault;
  readonly observer: Observer;
  readonly log: Logger;
  readonly now: () => number;
}
export function assemble(realm: Realm, { db, retry, vault, observer, log, now }: Parts) {
  const provider = new Provider(realm, log);
  const keys = new KeySet(provider.keys, now);
  const tokens = new Tokens(realm, keys, now);
  const online = new Online((token) => provider.active(token), now);
  const sessions = new Sessions(db, retry, realm, vault, provider, tokens, online, observer, now);
  const login = new Login(realm, provider, keys, sessions, vault, log, now);
  return { provider, keys, tokens, sessions, login };
}
