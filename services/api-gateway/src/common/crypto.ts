import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest();
export const token = (bytes = 32) => randomBytes(bytes).toString("base64url");
export function same(a: string, b: string) {
  const x = sha256(a),
    y = sha256(b);
  return timingSafeEqual(x, y);
}
// One JSON text per value: members sorted, no insignificant whitespace. It feeds fingerprints and
// the audit digest, where PostgreSQL may return members in another order than they were written.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value ?? null);
}
// Each purpose gets its own key, so a value made for one use is worthless for another. The first
// secret writes; the others are former secrets that may still be read during a rotation.
export class Vault {
  private readonly keys = new Map<string, Buffer>();
  constructor(private readonly secrets: readonly string[]) {
    if (!secrets.length) throw Error("No secret");
  }
  private key(purpose: string, i: number) {
    const name = i + "/" + purpose;
    let key = this.keys.get(name);
    if (!key) {
      key = Buffer.from(hkdfSync("sha256", this.secrets[i]!, "", "agentforge/" + purpose, 32));
      this.keys.set(name, key);
    }
    return key;
  }
  mac(purpose: string, ...parts: string[]) {
    return createHmac("sha256", this.key("mac/" + purpose, 0))
      .update(JSON.stringify(parts))
      .digest("base64url");
  }
  verify(purpose: string, mac: string, ...parts: string[]) {
    return this.secrets.some((_, i) =>
      same(
        mac,
        createHmac("sha256", this.key("mac/" + purpose, i))
          .update(JSON.stringify(parts))
          .digest("base64url"),
      ),
    );
  }
  // AES-256-GCM. The context ties a sealed value to its row or cookie, so it cannot be moved.
  seal(purpose: string, context: string, value: unknown) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key("seal/" + purpose, 0), iv);
    cipher.setAAD(Buffer.from(context));
    const text = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), text]);
  }
  open<T>(purpose: string, context: string, sealed: Buffer): T | undefined {
    if (sealed.length < 29) return;
    for (let i = 0; i < this.secrets.length; i++) {
      try {
        const d = createDecipheriv(
          "aes-256-gcm",
          this.key("seal/" + purpose, i),
          sealed.subarray(0, 12),
          { authTagLength: 16 },
        );
        d.setAAD(Buffer.from(context));
        d.setAuthTag(sealed.subarray(12, 28));
        return JSON.parse(
          Buffer.concat([d.update(sealed.subarray(28)), d.final()]).toString("utf8"),
        ) as T;
      } catch {
        // Try the previous secret, if there is one.
      }
    }
    return;
  }
}
