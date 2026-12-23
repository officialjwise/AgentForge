// A browser with one of our pages open. It keeps cookies the way a real one does, refuses a cookie
// that a real one would not protect, and sends what the web application sends.
import assert from "node:assert/strict";
import type { Account, Issuer, Session } from "../issuer";
import { id, type Answer, type Ask, type Setup } from "./setup";
export const chrome =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
export class Browser {
  readonly jar = new Map<string, string>();
  csrf = "";
  constructor(
    readonly f: Setup,
    readonly idp: Issuer,
    readonly agent = chrome,
  ) {}
  get session() {
    return this.jar.get("__Host-af_session");
  }
  // The same person's other window: it knows the same cookies from here on and keeps its own.
  copy() {
    const other = new Browser(this.f, this.idp, this.agent);
    for (const [k, v] of this.jar) other.jar.set(k, v);
    other.csrf = this.csrf;
    return other;
  }
  readonly ask = async (method: string, url: string, a: Ask = {}): Promise<Answer> => {
    const unsafe = method !== "GET";
    const answer = await this.f.ask(undefined, method, url, {
      ...a,
      headers: {
        "user-agent": this.agent,
        ...(this.jar.size ? { cookie: [...this.jar].map(([k, v]) => k + "=" + v).join("; ") } : {}),
        ...(unsafe ? { origin: id.webOrigin, "x-csrf-token": this.csrf } : {}),
        ...a.headers,
      },
    });
    for (const line of [answer.headers["set-cookie"] ?? []].flat() as string[]) this.keep(line);
    return answer;
  };
  private keep(line: string) {
    const [pair, ...attributes] = line.split("; ");
    const [name, value] = pair!.split("=") as [string, string];
    assert.match(name, /^__Host-/);
    const age = attributes.find((x) => x.startsWith("Max-Age="));
    assert.deepEqual(
      attributes.filter((x) => x !== age).sort(),
      ["HttpOnly", "Path=/", "SameSite=Lax", "Secure"],
      line,
    );
    if (age === "Max-Age=0") this.jar.delete(name);
    else this.jar.set(name, value);
  }
  // The whole way: our address, the provider's pages, and back.
  async signIn(
    who: Account | Session,
    query: Record<string, string> = {},
    at: Parameters<Issuer["visit"]>[2] = {},
  ) {
    const q = new URLSearchParams(query).toString();
    const start = await this.ask("GET", "/api/v1/auth/login" + (q && "?" + q));
    assert.equal(start.status, 302, JSON.stringify(start.json));
    const visit = this.idp.visit(String(start.headers.location), who, at);
    const done = await this.ask("GET", visit.url);
    assert.equal(done.status, 302, JSON.stringify(done.json));
    const page = await this.ask("GET", "/api/v1/auth/session");
    this.csrf = page.json?.csrf_token ?? "";
    return { ...visit, start, done, to: String(done.headers.location), page };
  }
}
