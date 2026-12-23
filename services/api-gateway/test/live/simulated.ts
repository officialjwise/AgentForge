// Stands in for Google and GitHub, inside this test process and for a realm of its own that the test
// creates and removes. The realms that people use never learn of it. It shows that Keycloak's and the
// gateway's side work; whether the real providers agree can only be seen with real credentials.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { bridge } from "./bridge";
export interface Someone {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly verified?: boolean;
}
interface Grant {
  readonly who: Someone;
  readonly query: URLSearchParams;
}
type Page = { left?: URL; open(url: string): Promise<Page> } & Record<string, any>;
const random = () => randomBytes(24).toString("base64url");
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const part = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
export const client = { id: "simulated-" + random(), secret: random() };
export class Simulated {
  readonly #grants = new Map<string, Grant>();
  readonly #tokens = new Map<string, Someone>();
  // The provider's own servers can fail while its page still works.
  down = false;
  readonly #server = createServer((request, response) => {
    void this.#answer(request).then(
      (body) => response.setHeader("content-type", "application/json").end(JSON.stringify(body)),
      () => response.writeHead(this.down ? 503 : 400).end("{}"),
    );
  });
  #close = () => {};
  async start() {
    this.#server.listen(0, "127.0.0.1");
    await once(this.#server, "listening");
    const { port } = this.#server.address() as AddressInfo;
    this.#close = await bridge(port);
    // Keycloak runs in a container; the person's browser never needs this address.
    return "http://host.docker.internal:" + port;
  }
  stop() {
    this.#close();
    this.#server.close();
  }
  // What someone does on the provider's page: agree, or turn back.
  approve(page: Page, who: Someone) {
    const query = page.left!.searchParams,
      code = random();
    this.#grants.set(code, { who, query });
    return this.#back(page, { code });
  }
  cancel(page: Page) {
    return this.#back(page, { error: "access_denied" });
  }
  #back(page: Page, answer: Record<string, string>) {
    const query = page.left!.searchParams;
    const to = new URL(query.get("redirect_uri")!);
    for (const [name, value] of Object.entries({ ...answer, state: query.get("state")! }))
      to.searchParams.set(name, value);
    return page.open(to.href);
  }
  async #answer(request: IncomingMessage): Promise<unknown> {
    if (this.down) throw Error();
    const { pathname } = new URL(request.url!, "http://localhost");
    if (pathname === "/google/keys")
      return {
        keys: [{ ...publicKey.export({ format: "jwk" }), kid: "1", use: "sig", alg: "RS256" }],
      };
    if (pathname === "/google/token" || pathname === "/login/oauth/access_token")
      return this.#exchange(request, pathname);
    const who = this.#tokens.get(
      /^(?:Bearer|token) (.+)$/i.exec(request.headers.authorization ?? "")?.[1] ?? "",
    );
    if (!who) throw Error();
    const { id, name, email, verified = true } = who;
    if (pathname === "/google/userinfo") return { sub: id, name, email, email_verified: verified };
    if (pathname === "/user") return { id: Number(id), login: "person-" + id, name, email: null };
    if (pathname === "/user/emails") return [{ email, primary: true, verified, visibility: null }];
    throw Error();
  }
  async #exchange(request: IncomingMessage, pathname: string) {
    let text = "";
    for await (const chunk of request) text += chunk;
    const form = new URLSearchParams(text);
    const basic = Buffer.from(
      /^Basic (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "",
      "base64",
    );
    const [id = form.get("client_id"), secret = form.get("client_secret")] = basic.length
      ? basic.toString().split(":").map(decodeURIComponent)
      : [];
    const grant = this.#grants.get(form.get("code") ?? "");
    this.#grants.delete(form.get("code") ?? "");
    if (!grant || id !== client.id || secret !== client.secret) throw Error();
    const { who, query } = grant;
    if (form.get("redirect_uri") !== query.get("redirect_uri")) throw Error();
    const token = random();
    this.#tokens.set(token, who);
    if (pathname !== "/google/token")
      return { access_token: token, token_type: "bearer", scope: "read:user,user:email" };
    const proof = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    if (query.get("code_challenge_method") !== "S256" || query.get("code_challenge") !== proof)
      throw Error();
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: "https://accounts.google.com",
      aud: client.id,
      sub: who.id,
      iat: now,
      exp: now + 300,
      nonce: query.get("nonce"),
      name: who.name,
      email: who.email,
      email_verified: who.verified ?? true,
    };
    const input = part({ alg: "RS256", kid: "1", typ: "JWT" }) + "." + part(claims);
    const signature = sign("sha256", Buffer.from(input), privateKey).toString("base64url");
    return {
      access_token: token,
      id_token: input + "." + signature,
      token_type: "Bearer",
      expires_in: 300,
    };
  }
}
// The customer realm under another name, with the two providers pointing here.
export const realm = "agentforge-simulated-providers";
export function providers(address: string, reviewed: readonly Record<string, any>[]) {
  const find = (alias: string) => reviewed.find((p) => p.alias === alias)!;
  const google = find("google"),
    github = find("github");
  return [
    {
      ...google,
      // Keycloak's Google provider cannot be pointed anywhere else, so its general one stands in.
      providerId: "oidc",
      config: {
        ...google.config,
        issuer: "https://accounts.google.com",
        authorizationUrl: "https://google.invalid/authorize",
        tokenUrl: address + "/google/token",
        userInfoUrl: address + "/google/userinfo",
        jwksUrl: address + "/google/keys",
        validateSignature: "true",
        clientAuthMethod: "client_secret_post",
      },
    },
    // The real one, which also serves GitHub Enterprise and therefore has an address to set.
    { ...github, config: { ...github.config, baseUrl: address, apiUrl: address } },
  ];
}
