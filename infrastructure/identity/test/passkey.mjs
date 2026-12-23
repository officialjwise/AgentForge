// A passkey made of software, for tests that walk Keycloak's pages without a browser. It does what an
// authenticator and the browser around it do (WebAuthn Level 2, sections 6.5 and 7), with a key that
// lives in this process only.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { base } from "../cli.mjs";

const sha256 = (data) => createHash("sha256").update(data).digest();
const b64 = (data) => Buffer.from(data).toString("base64url");
// The few kinds of CBOR (RFC 8949) that an attestation needs.
function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
}
function cbor(value) {
  if (typeof value === "number") return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === "string") return Buffer.concat([head(3, value.length), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  return Buffer.concat([head(5, value.size), ...[...value].flat().map(cbor)]);
}
// Somebody touched the authenticator, and it knows who they are.
const present = 0x01,
  verified = 0x04,
  attested = 0x40;
// What the page hands to the browser.
const given = (page, name) => {
  const found = new RegExp(`\\b${name}\\s*:\\s*"([^"]*)"`).exec(page.html)?.[1];
  if (found === undefined) throw Error(`The page ${page.id} names no ${name}: ${page.title}`);
  return found;
};

export class Passkey {
  id = randomBytes(16);
  count = 0;
  constructor(label = "Software passkey") {
    this.label = label;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = privateKey;
    this.point = publicKey.export({ format: "jwk" });
  }
  #client(page, type) {
    const challenge = given(page, "challenge");
    return Buffer.from(JSON.stringify({ type, challenge, origin: base, crossOrigin: false }));
  }
  #data(page, flags, ...more) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++this.count);
    return Buffer.concat([sha256(given(page, "rpId")), Buffer.from([flags]), count, ...more]);
  }
  // On the page that adds one.
  register(page) {
    const { x, y } = this.point;
    const key = new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(x, "base64url")],
      [-3, Buffer.from(y, "base64url")],
    ]);
    const length = Buffer.from([0, this.id.length]);
    const data = this.#data(
      page,
      present | verified | attested,
      Buffer.alloc(16),
      length,
      this.id,
      cbor(key),
    );
    const attestation = new Map([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", data],
    ]);
    return page.submit("register", {
      clientDataJSON: b64(this.#client(page, "webauthn.create")),
      attestationObject: b64(cbor(attestation)),
      publicKeyCredentialId: b64(this.id),
      authenticatorLabel: this.label,
      transports: "internal",
    });
  }
  // On the page that asks for one.
  use(page) {
    const client = this.#client(page, "webauthn.get");
    const data = this.#data(page, present | verified);
    const signature = sign("sha256", Buffer.concat([data, sha256(client)]), this.key);
    return page.submit("webauth", {
      clientDataJSON: b64(client),
      authenticatorData: b64(data),
      signature: b64(signature),
      credentialId: b64(this.id),
      userHandle: "",
    });
  }
}
