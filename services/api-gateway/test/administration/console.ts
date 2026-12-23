import assert from "node:assert/strict";
import type { Account, Issuer, Session } from "../issuer";
import type { Answer, Ask } from "../integration/asking";
import { chrome } from "../integration/browser";
import { id, type Bureau } from "./staff";
export const cookie = "__Host-af_staff_session";
// The console with one page open. It keeps cookies the way a browser does.
export class Console {
  readonly jar = new Map<string, string>();
  csrf = "";
  constructor(
    readonly f: Bureau,
    readonly idp: Issuer,
  ) {}
  copy() {
    const other = new Console(this.f, this.idp);
    for (const [k, v] of this.jar) other.jar.set(k, v);
    other.csrf = this.csrf;
    return other;
  }
  readonly ask = async (method: string, url: string, a: Ask = {}): Promise<Answer> => {
    const answer = await this.f.ask(undefined, method, url, {
      ...a,
      headers: {
        "user-agent": chrome,
        ...(this.jar.size ? { cookie: [...this.jar].map((p) => p.join("=")).join("; ") } : {}),
        ...(method === "GET" ? {} : { origin: id.webOrigin, "x-csrf-token": this.csrf }),
        ...a.headers,
      },
    });
    for (const line of [answer.headers["set-cookie"] ?? []].flat() as string[]) {
      const [pair, ...attributes] = line.split("; ");
      const [name, value] = pair!.split("=") as [string, string];
      assert.match(name, /^__Host-af_staff_/);
      for (const a of ["HttpOnly", "Path=/", "SameSite=Lax", "Secure"])
        assert.ok(attributes.includes(a), line);
      if (attributes.includes("Max-Age=0")) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return answer;
  };
  async signIn(who: Account | Session, at: Parameters<Issuer["visit"]>[2] = {}) {
    const start = await this.ask("GET", "/admin/v1/auth/login?return=/overview");
    assert.equal(start.status, 302, JSON.stringify(start.json));
    const asked = new URL(String(start.headers.location)).searchParams;
    const visit = this.idp.visit(String(start.headers.location), who, at);
    const done = await this.ask("GET", visit.url);
    assert.equal(done.status, 302, JSON.stringify(done.json));
    const page = await this.ask("GET", "/admin/v1/auth/session");
    this.csrf = page.json?.csrf_token ?? "";
    return { ...visit, asked, to: String(done.headers.location), page };
  }
}
