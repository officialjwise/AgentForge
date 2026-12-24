// Somebody at a browser with one of the synthetic accounts: signs in on Keycloak's pages, then calls
// the API the way the web application does. `send` hands a request to the API and returns its answer.
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Page } from "../identity/pages.mjs";
import { totp } from "../identity/totp.mjs";

// The two applications: where each has its API, and the name of its session cookie.
export const customers = { api: "/api/v1", cookie: "__Host-af_session" };
export const staff = { api: "/admin/v1", cookie: "__Host-af_staff_session" };

// Fills in the provider's pages until the browser leaves them.
export async function enter(page, email, { password, totp: key }) {
  // Whoever is signed in already may be asked for the second factor only.
  if (page.tag("kc-form-login")) await page.submit("kc-form-login", { username: email, password });
  const code = () => page.submit("kc-otp-login-form", { otp: totp(key) });
  if (page.id === "login-otp") await code();
  // A code works once, so this one was used a moment ago. The next is never far away, and another
  // wrong one straight after would lock the account for a minute.
  if (page.id === "login-otp") {
    await nextCode();
    await code();
  }
  if (!page.left) throw Error(`${email} could not sign in. The page says: ${page.text}`);
  return page;
}
// Every account has a code that nobody has used from then on.
export const nextCode = () => delay(30500 - (Date.now() % 30000));

export class Visitor {
  #cookies = new Map();
  #csrf = "";
  constructor(send, origin, application = customers) {
    this.send = send;
    this.origin = origin;
    this.application = application;
  }
  async signIn(email, account) {
    const { api } = this.application;
    const { location } = await this.ask("GET", api + "/auth/login");
    const page = await enter(await new Page().open(location), email, account);
    this.page = page;
    await this.ask("GET", page.left.pathname + page.left.search);
    const { json } = await this.ask("GET", api + "/auth/session");
    if (!json.csrf_token) throw Error(`${email} came back without a session`);
    this.#csrf = json.csrf_token;
    return this;
  }
  // What the browser holds, for a program that goes on in its place.
  get session() {
    return { cookie: this.#cookies.get(this.application.cookie), csrf: this.#csrf };
  }
  signOut() {
    return this.ask("POST", this.application.api + "/sessions/current/revoke", {});
  }
  async ask(method, url, body) {
    const headers = { cookie: [...this.#cookies].map((pair) => pair.join("=")).join("; ") };
    if (method !== "GET")
      Object.assign(headers, {
        origin: this.origin,
        "x-csrf-token": this.#csrf,
        "idempotency-key": randomUUID(),
      });
    const answer = await this.send({ method, url, headers, body });
    for (const line of answer.cookies) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      if (/; Max-Age=0/i.test(line)) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
    if (answer.status >= 400) {
      const { code, reason } = answer.json ?? {};
      throw Error(`${method} ${url}: ${answer.status} ${code ?? ""} ${reason ?? ""}`.trim());
    }
    return answer;
  }
  // Every page of a list.
  async all(url) {
    const items = [];
    for (let cursor = ""; cursor !== null;) {
      const { json } = await this.ask("GET", `${url}?limit=100${cursor && "&cursor=" + cursor}`);
      items.push(...json.data);
      cursor = json.page.next_cursor;
    }
    return items;
  }
}

// Requests to an application inside this process, without a port.
export const inside =
  (app) =>
  async ({ body, ...request }) => {
    const answer = await app.inject({ ...request, ...(body && { payload: body }) });
    return {
      status: answer.statusCode,
      location: answer.headers.location,
      cookies: [answer.headers["set-cookie"] ?? []].flat(),
      json: answer.body ? answer.json() : undefined,
    };
  };
// The browsers of the synthetic accounts, by address. `accounts` has the password and the app of each.
export function browsers(send, origin, accounts, application) {
  const here = new Map();
  const another = (email) => new Visitor(send, origin, application).signIn(email, accounts[email]);
  return {
    // A second browser of the same person.
    another,
    // The usual one, opened when it is needed for the first time.
    async visit(email) {
      if (!here.has(email)) here.set(email, await another(email));
      return here.get(email);
    },
    // Their session has ended, so the next visit is another sign-in.
    forget: (email) => here.delete(email),
    signOut: () => Promise.all([...here.values()].map((v) => v.signOut().catch(() => {}))),
  };
}
