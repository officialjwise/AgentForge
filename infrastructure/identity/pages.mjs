// A very small browser over fetch: cookies, redirects and form posts. Enough to walk Keycloak's pages
// without starting Chromium. Scripts do not run, so passkeys need the browser tests.
import { createHash, createPrivateKey, randomBytes, sign } from "node:crypto";
import { base } from "./cli.mjs";
import { publicJwk, secrets } from "./store.mjs";

const keys = secrets();
const entities = { quot: '"', lt: "<", gt: ">", amp: "&" };
const unescape = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(quot|lt|gt|amp);/g, (_, n) => entities[n]);
export const plain = (html) =>
  unescape(html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
export const random = () => randomBytes(32).toString("base64url");
export const issuer = (realm) => `${base}/realms/${realm}`;
const attribute = (tag, name) => unescape(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "");

export class Page {
  cookies = new Map();
  html = "";
  // Set when Keycloak sends the browser to an address outside itself, such as the application's callback.
  left = undefined;

  async open(url, init) {
    this.left = undefined;
    for (let hop = 0; hop < 12; hop++) {
      this.url = url;
      if (!url.startsWith(base)) {
        this.html = "";
        this.left = new URL(url);
        return this;
      }
      const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
      const r = await fetch(url, {
        redirect: "manual",
        ...init,
        headers: { accept: "text/html", ...init?.headers, cookie },
      });
      for (const line of r.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
        if (/max-age=0/i.test(line)) this.cookies.delete(name);
        else this.cookies.set(name, value);
      }
      const body = await r.text();
      const next = r.headers.get("location");
      if (!next) {
        this.html = body;
        this.status = r.status;
        return this;
      }
      url = new URL(next, url).href;
      init = undefined;
    }
    throw Error("Too many redirects");
  }
  get id() {
    return attribute(/<body[^>]*>/.exec(this.html)?.[0] ?? "", "data-page-id").replace(
      /^login-/,
      "",
    );
  }
  get title() {
    return plain(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(this.html)?.[1] ?? "");
  }
  get text() {
    return plain(/<div class="auth-panel">([\s\S]*?)<\/main>/.exec(this.html)?.[1] ?? "");
  }
  tag(id) {
    return new RegExp(`<[a-z]+[^>]*\\sid="${id}"[^>]*>`).exec(this.html)?.[0] ?? "";
  }
  follow(pattern) {
    const link = [...this.html.matchAll(/<a\s[^>]*>/g)].find(([t]) =>
      pattern.test(attribute(t, "href")),
    );
    if (!link) throw Error(`No link ${pattern} on ${this.id}: ${this.title}`);
    return this.open(new URL(attribute(link[0], "href"), this.url).href);
  }
  submit(form, values) {
    const found = [...this.html.matchAll(/(<form\s[^>]*>)([\s\S]*?)<\/form>/g)].find(
      ([, tag]) => !form || attribute(tag, "id") === form,
    );
    if (!found)
      throw Error(`No form ${form} on ${this.id || this.left}: ${this.status} ${this.title}`);
    const fields = {};
    for (const [tag] of found[2].matchAll(/<input\s[^>]*>/g)) {
      const optional = ["checkbox", "radio"].includes(attribute(tag, "type"));
      if (attribute(tag, "name") && (!optional || /\schecked/.test(tag)))
        fields[attribute(tag, "name")] = attribute(tag, "value");
    }
    return this.open(new URL(attribute(found[1], "action"), this.url).href, {
      method: "POST",
      body: new URLSearchParams({ ...fields, ...values }),
    });
  }
}

export async function post(url, fields) {
  const r = await fetch(url, { method: "POST", body: new URLSearchParams(fields) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
}
export const claims = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url"));
export function pkce() {
  const verifier = random();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, query: { code_challenge: challenge, code_challenge_method: "S256" } };
}
function assertion({ id, key, realm }) {
  const now = Math.floor(Date.now() / 1000);
  const part = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const head = { alg: "ES256", kid: publicJwk(keys[key]).kid };
  const body = { iss: id, sub: id, aud: issuer(realm), jti: random(), iat: now, exp: now + 30 };
  const input = `${part(head)}.${part(body)}`;
  const pem = { key: Buffer.from(keys[key], "base64url"), format: "der", type: "pkcs8" };
  const signature = sign("sha256", Buffer.from(input), {
    key: createPrivateKey(pem),
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${signature.toString("base64url")}`;
}
// Starts one authorization request, as the application would.
export async function start(client, query = {}, page = new Page()) {
  const { verifier, query: proof } = pkce();
  page.verifier = verifier;
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: client.redirect,
    response_type: "code",
    scope: "openid",
    state: random(),
    nonce: random(),
    ...proof,
    ...query,
  });
  return page.open(`${issuer(client.realm)}/protocol/openid-connect/auth?${q}`);
}
// A client that has a key signs for itself.
const ask = (client, endpoint, fields) =>
  post(`${issuer(client.realm)}/protocol/openid-connect/${endpoint}`, {
    client_id: client.id,
    ...(client.key && {
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion(client),
    }),
    ...fields,
  });
// What the token endpoint gives a client.
export async function exchange(client, fields) {
  const { status, body } = await ask(client, "token", fields);
  if (status !== 200) throw Error(`Token request failed: ${status} ${body?.error}`);
  return body;
}
// Ends the session at Keycloak, as an application does when somebody signs out.
export async function leave(client, refresh_token) {
  const { status } = await ask(client, "logout", { refresh_token });
  if (status !== 204) throw Error("Sign-out failed: " + status);
}
// Exchanges the code in the callback for tokens.
export function arrive(client, page) {
  const code = page.left?.searchParams.get("code");
  if (!code) throw Error(`No code: ${page.left?.searchParams.get("error") ?? page.title}`);
  return exchange(client, {
    grant_type: "authorization_code",
    code,
    redirect_uri: client.redirect,
    code_verifier: page.verifier,
  });
}
// The same for a test that only looks at the access token's claims.
export const finish = async (client, page) => claims((await arrive(client, page)).access_token);
