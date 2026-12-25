// The provider's administration interface inside the test process: accounts, how somebody signs in with
// them, and the links that were sent. It answers as Keycloak does; the tests in test/live ask the real one.
import { randomUUID } from "node:crypto";
export interface Way {
  readonly id: string;
  // password, otp or webauthn
  readonly type: string;
  readonly userLabel?: string;
  readonly createdDate: number;
}
export interface Held {
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly firstName?: string;
  readonly lastName?: string;
  emailVerified: boolean;
  enabled: boolean;
  ways: Way[];
  readonly links: {
    readonly client: string | null;
    // How long it works.
    readonly seconds: number;
    readonly actions: readonly string[];
  }[];
  // How often all of its sessions were ended.
  ended: number;
}
export type Answer = [status: number, body?: object | undefined, location?: string];
export const way = (type: string, userLabel?: string): Way => ({
  id: randomUUID(),
  type,
  ...(userLabel ? { userLabel } : {}),
  createdDate: Date.now(),
});
export class Directory {
  readonly accounts = new Map<string, Held>();
  // Every request that arrived.
  readonly asked: string[] = [];
  put(account: Partial<Held> & Pick<Held, "email">): Held {
    const held: Held = {
      id: randomUUID(),
      username: account.email,
      enabled: true,
      emailVerified: true,
      ways: [],
      links: [],
      ended: 0,
      ...account,
    };
    this.accounts.set(held.id, held);
    return held;
  }
  at(email: string) {
    return [...this.accounts.values()].filter((a) => a.email === email.toLowerCase());
  }
  answer(method: string, url: URL, body: unknown): Answer {
    const [, place, id = "", what = "", which = ""] = url.pathname.split("/");
    this.asked.push(
      [method, ...[place, id && ":id", what, which && ":id"].filter(Boolean)].join(" "),
    );
    if (place !== "users") return [404];
    if (!id) return method === "GET" ? this.search(url.searchParams) : this.create(body as Held);
    const held = this.accounts.get(id);
    if (!held) return [404, { error: "User not found" }];
    switch (method + " " + what) {
      case "GET ":
        return [200, this.wire(held)];
      case "PUT ":
        held.enabled = (body as Partial<Held>).enabled ?? held.enabled;
        held.emailVerified = (body as Partial<Held>).emailVerified ?? held.emailVerified;
        return [204];
      case "DELETE ":
        this.accounts.delete(id);
        return [204];
      case "POST logout":
        held.ended++;
        return [204];
      case "PUT execute-actions-email":
        if (!held.enabled) return [400, { errorMessage: "User is disabled" }];
        held.links.push({
          client: url.searchParams.get("client_id"),
          seconds: Number(url.searchParams.get("lifespan")),
          actions: body as string[],
        });
        return [204];
      case "GET credentials":
        return [200, held.ways];
      case "DELETE credentials": {
        const left = held.ways.filter((w) => w.id !== which);
        if (left.length === held.ways.length) return [404, { error: "Credential not found" }];
        held.ways = left;
        return [204];
      }
    }
    return [404];
  }
  private wire({ id, username, email, firstName, lastName, emailVerified, enabled }: Held) {
    return { id, username, email, firstName, lastName, emailVerified, enabled };
  }
  private search(q: URLSearchParams): Answer {
    const email = q.get("email") ?? "";
    const all = [...this.accounts.values()].filter((a) =>
      q.get("exact") === "true" ? a.email === email : a.email.includes(email),
    );
    return [200, all.map((a) => this.wire(a))];
  }
  private create({ username, email, firstName, lastName, enabled, emailVerified }: Held): Answer {
    if (this.at(email).length) return [409, { errorMessage: "User exists with same username" }];
    const { id } = this.put({
      username: username.toLowerCase(),
      email: email.toLowerCase(),
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      enabled,
      emailVerified,
    });
    return [201, undefined, "/users/" + id];
  }
}
