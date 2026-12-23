// Somebody at a browser with one of the synthetic accounts: signs in on Keycloak's pages, then calls
// the API the way the web application does. `send` hands a request to the API and returns its answer.
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Page } from "../identity/pages.mjs";
import { totp } from "../identity/totp.mjs";

export class Visitor {
  #cookies = new Map();
  #csrf = "";
  constructor(send, origin) {
    this.send = send;
    this.origin = origin;
  }
  async signIn(email, account) {
    const { location } = await this.ask("GET", "/api/v1/auth/login");
    const page = await new Page().open(location);
    await page.submit("kc-form-login", { username: email, password: account.password });
    const code = () => page.submit("kc-otp-login-form", { otp: totp(account.totp) });
    if (page.id === "login-otp") await code();
    // A code works once, so this one was used a moment ago. The next is never far away, and another
    // wrong one straight after would lock the account for a minute.
    if (page.id === "login-otp") {
      await delay(30500 - (Date.now() % 30000));
      await code();
    }
    if (!page.left) throw Error(`${email} could not sign in. The page says: ${page.text}`);
    await this.ask("GET", page.left.pathname + page.left.search);
    const { json } = await this.ask("GET", "/api/v1/auth/session");
    if (!json.csrf_token) throw Error(`${email} came back without a session`);
    this.#csrf = json.csrf_token;
    return this;
  }
  signOut() {
    return this.ask("POST", "/api/v1/sessions/current/revoke", {});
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
