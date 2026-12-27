import { constants, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 4A accepts the service tokens of Phase 3B with code of its own, in another language. This
// puts the shared cases to the control plane's check, and internal/auth/auth_test.go of
// services/sandbox-manager puts them to the broker's. A change on one side alone fails.

interface Case {
  readonly name: string;
  readonly algorithm?: string;
  readonly header?: Readonly<Record<string, string | null>>;
  readonly set?: Readonly<Record<string, unknown>>;
  readonly remove?: readonly string[];
  readonly accepted: { readonly subject: string; readonly client: string } | null;
}
const { now, issuer, audience, good, cases } = JSON.parse(
  readFileSync(
    new URL("../fixtures/runtime/service-tokens/cases.v1.json", import.meta.url),
    "utf8",
  ),
) as {
  readonly now: number;
  readonly issuer: string;
  readonly audience: string;
  readonly good: Readonly<Record<string, unknown>>;
  readonly cases: readonly Case[];
};

interface Tokens {
  access(token: string): Promise<{ subject: string; client: string }>;
}
type Find = (header: { kid?: string }) => Promise<KeyObject>;
// The path is no literal, so that this package is not type-checked with the settings of another one.
const source = new URL("../../../services/api-gateway/src/identity/tokens.ts", import.meta.url);
const { Tokens } = (await import(/* @vite-ignore */ source.pathname)) as {
  Tokens: new (realm: object, keys: { find: Find }, now: () => number) => Tokens;
};

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
const known: Readonly<Record<string, KeyObject>> = { rsa: rsa.publicKey, ec: ec.publicKey };
const tokens = new Tokens(
  { issuer, audience, webClient: "forge-web" },
  {
    find: async ({ kid }) => {
      const key = kid === undefined ? undefined : known[kid];
      if (!key) throw new Error("no such key");
      return key;
    },
  },
  () => now * 1000,
);

const signers: Readonly<Record<string, (data: Buffer) => Buffer>> = {
  RS256: (data) => sign("sha256", data, rsa.privateKey),
  RS384: (data) => sign("sha384", data, rsa.privateKey),
  PS256: (data) =>
    sign("sha256", data, {
      key: rsa.privateKey,
      padding: constants.RSA_PKCS1_PSS_PADDING,
      saltLength: 32,
    }),
  ES256: (data) => sign("sha256", data, { key: ec.privateKey, dsaEncoding: "ieee-p1363" }),
};
function token({ algorithm = "RS256", header, set, remove = [] }: Case) {
  const kid = algorithm === "ES256" ? "ec" : "rsa";
  const head = Object.entries({ alg: algorithm, typ: "JWT", kid, ...header });
  const claims = Object.entries({ ...good, ...set }).filter(([name]) => !remove.includes(name));
  const part = (entries: [string, unknown][]) =>
    Buffer.from(JSON.stringify(Object.fromEntries(entries))).toString("base64url");
  const text = part(head.filter(([, value]) => value !== null)) + "." + part(claims);
  return text + "." + signers[algorithm]!(Buffer.from(text)).toString("base64url");
}

describe("tokens of services at the control plane", () => {
  it.each(cases)("$name", async (c) => {
    const answer = tokens.access(token(c));
    if (c.accepted) expect(await answer).toMatchObject(c.accepted);
    else await expect(answer).rejects.toMatchObject({ code: "auth.unauthenticated" });
  });
});
