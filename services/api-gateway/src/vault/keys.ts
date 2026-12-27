// The key with which a service signs its requests to the evidence store. It signs nothing else, and the
// store accepts it from this one service only.
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { keyId } from "./document";
export interface Signer {
  // As the store knows this service.
  readonly service: string;
  readonly id: string;
  readonly key: KeyObject;
}
// The 32 bytes of the public key, as every record of the contract names it.
export const raw = (key: KeyObject) =>
  Buffer.from(createPublicKey(key as never).export({ format: "jwk" }).x!, "base64url");
export function signer(service: string, key: KeyObject): Signer {
  if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") throw Error("Not a key");
  return { service, id: keyId(raw(key)), key };
}
// Refuses a key that anybody else on this machine could have read or put there.
export function openKey(service: string, path: string): Signer {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { mode, uid, size } = fstatSync(file);
    if ((mode & constants.S_IFMT) !== constants.S_IFREG || mode & 0o077 || size > 4096)
      throw Error("Not a private file");
    if (uid !== process.getuid?.()) throw Error("The file of somebody else");
    return signer(service, createPrivateKey(readFileSync(file)));
  } finally {
    closeSync(file);
  }
}
