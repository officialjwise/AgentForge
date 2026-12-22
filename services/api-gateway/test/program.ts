// A customer's program: it does with its credential what the documentation tells it to do.
import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import { SignJWT } from "jose";
export function pair() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  return { privateKey, jwk: { kty: "EC", crv: "P-256", x, y } };
}
// An access token from the identity provider, or undefined when it refuses the credential.
export async function token(issuer: string, client: string, credential: string | KeyObject) {
  const form = new URLSearchParams({ grant_type: "client_credentials" }),
    headers: Record<string, string> = {};
  if (typeof credential === "string")
    headers.authorization = "Basic " + Buffer.from(client + ":" + credential).toString("base64");
  else {
    form.set("client_id", client);
    form.set("client_assertion_type", "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
    form.set(
      "client_assertion",
      await new SignJWT({})
        .setProtectedHeader({ alg: "ES256" })
        .setIssuer(client)
        .setSubject(client)
        .setAudience(issuer)
        .setJti(randomUUID())
        .setIssuedAt()
        .setExpirationTime("1m")
        .sign(credential),
    );
  }
  const url = issuer + "/protocol/openid-connect/token";
  const r = await fetch(url, { method: "POST", headers, body: form });
  return ((await r.json()) as { access_token?: string }).access_token;
}
