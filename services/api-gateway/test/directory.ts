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
  username: string;
  email: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly attributes?: Readonly<Record<string, readonly string[]>>;
  emailVerified: boolean;
  enabled: boolean;
  ways: Way[];
  // The providers at which an account is connected.
  connected: string[];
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
      connected: [],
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
        return this.change(held, body as Partial<Held>);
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
      case "GET federated-identity":
        return [
          200,
          held.connected.map((identityProvider) => ({
            identityProvider,
            userId: "1",
            userName: held.email,
          })),
        ];
    }
    return [404];
  }
  private wire({ ways, connected, links, ended, ...account }: Held) {
    return account;
  }
  // Only what the request names. An address belongs to one account, and the user name follows it.
  private change(held: Held, { email, emailVerified, enabled }: Partial<Held>): Answer {
    const address = email?.toLowerCase();
    if (address && this.at(address).some((a) => a !== held))
      return [409, { errorMessage: "User exists with same username or email" }];
    if (address) held.email = held.username = address;
    held.emailVerified = emailVerified ?? held.emailVerified;
    held.enabled = enabled ?? held.enabled;
    return [204];
  }
  private search(q: URLSearchParams): Answer {
    const email = q.get("email") ?? "";
    const all = [...this.accounts.values()].filter((a) =>
      q.get("exact") === "true" ? a.email === email : a.email.includes(email),
    );
    return [200, all.map((a) => this.wire(a))];
  }
  private create(asked: Held): Answer {
    const { email, firstName, lastName, attributes, enabled, emailVerified } = asked;
    if (this.at(email).length) return [409, { errorMessage: "User exists with same username" }];
    const { id } = this.put({
      username: email.toLowerCase(),
      email: email.toLowerCase(),
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(attributes ? { attributes } : {}),
      enabled,
      emailVerified,
    });
    return [201, undefined, "/users/" + id];
  }
}
