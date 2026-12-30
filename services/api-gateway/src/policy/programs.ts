// Which program asks. Each has a key of its own and signs every question with it: a short-lived token for
// exactly this text. The other half of the key stands in the list of programs.
import { createHash, createPublicKey } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { decodeJwt, jwtVerify } from "jose";
import type { Pool } from "pg";
import { Authenticator, type Principal } from "../common/auth";
import { same } from "../common/crypto";
import { Problem } from "../common/errors/problem";
import { suffix } from "../common/ids";
import { scoped, type Retry } from "../db/transaction";
export const audience = "forge-policy";
export const kind = "agentforge-program+jwt";
// Seconds. A question that comes twice gets the same answer, so nobody gains from sending one again.
export const lifetime = 60;
const tolerance = 5;
export const program = new RegExp("^svc_" + suffix + "$");
export const digest = (text: Buffer | string) =>
  "sha256:" + createHash("sha256").update(text).digest("hex");
// The 32 bytes of an Ed25519 key, as the list has them.
export const publicKey = (x: string) =>
  createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
export class Programs extends Authenticator {
  constructor(
    private readonly db: Pool,
    private readonly retry: Retry,
    private readonly now: () => number,
  ) {
    super();
  }
  // Every refusal is the same one, so nobody learns which programs there are.
  async authenticate(req: FastifyRequest): Promise<Principal | undefined> {
    const { authorization } = req.headers;
    if (authorization === undefined) return;
    // Without its text there is nothing to hold the signature against. That says nothing about a program.
    if (!req.rawBody) throw new Problem("request.unsupported_media_type");
    const [, token] = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization) ?? [];
    const id = token && token.length <= 2048 ? issuer(token) : undefined;
    const key = id && (await this.key(id));
    if (!token || !key || !(await this.signed(token, id, key, req.rawBody)))
      throw new Problem("auth.unauthenticated");
    return { type: "service", id, client: id, via: "bearer" };
  }
  private async key(id: string) {
    const { rows } = await scoped(this.db, this.retry, {}, (tx) =>
      tx.query<{ public_key: string }>(
        "SELECT public_key FROM policy.programs WHERE id=$1 AND ended_at IS NULL",
        [id],
      ),
    );
    return rows[0]?.public_key;
  }
  private async signed(token: string, id: string, key: string, text: Buffer | undefined) {
    try {
      const { payload } = await jwtVerify(token, publicKey(key), {
        algorithms: ["EdDSA"],
        typ: kind,
        issuer: id,
        audience,
        maxTokenAge: lifetime,
        clockTolerance: tolerance,
        currentDate: new Date(this.now()),
      });
      return typeof payload.body === "string" && !!text && same(payload.body, digest(text));
    } catch {
      return false;
    }
  }
}
function issuer(token: string) {
  try {
    const { iss } = decodeJwt(token);
    return iss !== undefined && program.test(iss) ? iss : undefined;
  } catch {
    return;
  }
}
