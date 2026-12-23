// What the holder of the recovery key signs, away from this system, to ask for a recovery: one compact
// JWS over a small document. It says for which platform it is, for whom and until when, so it is worth
// nothing anywhere else, for anybody else or later.
import { createPublicKey, type KeyObject } from "node:crypto";
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import { CompactSign, compactVerify } from "jose";
import { closed, email, nullable, oneOf, record, text, time, type Infer } from "../../api/schema";
import { sha256, token } from "../../common/crypto";
import { outcomes } from "../recovery/handlers";
import { Refusal } from "./ceremony";
const format = "agentforge.platform-recovery-request.v1";
const typ = "agentforge-recovery+jws";
const day = 86400000;
// A signature that was forgotten in a drawer starts nothing.
export const longest = 7 * day;
// Two clocks differ by a minute or so.
export const skew = 60000;
const document = record({
  format: oneOf(format),
  // Where the staff of the platform sign in.
  issuer: text(500),
  // What becomes of it, see recovery.ts. It names the role as well, so nobody can sign for another one.
  outcome: oneOf(...outcomes),
  // The address with which the person signs in.
  person: email,
  // An owner whose account is lost. It is suspended when the new one takes over.
  replaces: nullable(email),
  reason: text(500, 12),
  nonce: { type: "string", pattern: "^[A-Za-z0-9_-]{22,86}$" } as const,
  issued_at: time,
  expires_at: time,
});
export type Request = Infer<typeof document>;
const ajv = new Ajv({ strict: true });
formats(ajv);
// Closed: something that this version does not know could be a condition that nobody would meet.
const readable = ajv.compile<Request>(closed(document) as object);
// Only a new owner takes the place of somebody.
const valid = (given: unknown): given is Request =>
  readable(given) && (given.replaces === null || given.outcome === "owner");
export const fingerprint = (key: KeyObject) => {
  const half = key.type === "private" ? createPublicKey(key) : key;
  return "sha256:" + sha256(half.export({ format: "der", type: "spki" })).toString("hex");
};
export async function sign(
  key: KeyObject,
  asked: Pick<Request, "issuer" | "outcome" | "person" | "replaces" | "reason">,
  { hours = 24, now = Date.now() } = {},
) {
  const request: Request = {
    format,
    ...asked,
    nonce: token(16),
    issued_at: new Date(now).toISOString(),
    expires_at: new Date(now + hours * 3600000).toISOString(),
  };
  if (!valid(request) || hours * 3600000 > longest || hours <= 0)
    throw Error(
      "Not a request that anybody would accept. Check the address, the reason and the time",
    );
  return new CompactSign(Buffer.from(JSON.stringify(request)))
    .setProtectedHeader({ alg: "EdDSA", typ })
    .sign(key);
}
// The digest covers what was signed, so the same request is recognized in whatever way it is written.
export async function open(text: string, anchor: KeyObject, issuer: string, now: Date) {
  const { payload, protectedHeader } = await compactVerify(text.trim(), anchor, {
    algorithms: ["EdDSA"],
  }).catch(() => {
    throw new Refusal("signature_invalid");
  });
  const request = parsed(payload);
  if (protectedHeader.typ !== typ || !request) throw new Refusal("signature_invalid");
  if (request.issuer !== issuer) throw new Refusal("other_platform");
  const [from, until] = [Date.parse(request.issued_at), Date.parse(request.expires_at)];
  if (from > now.getTime() + skew || until <= now.getTime() || until - from > longest)
    throw new Refusal("request_expired");
  return { ...request, digest: sha256(Buffer.from(payload)), anchor: fingerprint(anchor) };
}
export type Opened = Awaited<ReturnType<typeof open>>;
function parsed(payload: Uint8Array): Request | undefined {
  try {
    const request: unknown = JSON.parse(Buffer.from(payload).toString());
    return valid(request) ? request : undefined;
  } catch {
    return undefined;
  }
}
