// An identity provider inside the test process. It signs with real keys and answers the way Keycloak
// does. It can also issue what a real provider never would, which is what most of these tests need.
// It exists only for tests: the product's configuration has no way to select it.
import { createHash, createPublicKey, randomUUID, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { exportJWK, generateKeyPair, importJWK, jwtVerify, SignJWT, type JWK } from "jose";
import { Directory, type Answer } from "./directory";
export class Clock {
  private ahead = 0;
  private stopped: number | undefined;
  readonly now = () => (this.stopped ?? Date.now()) + this.ahead;
  get seconds() {
    return Math.floor(this.now() / 1000);
  }
  pass(seconds: number) {
    this.ahead += seconds * 1000;
  }
  // For a check at the very edge of a period: however long the test takes, no second passes in between.
  stop(t: TestContext) {
    this.stopped = Date.now();
    t.after(() => (this.stopped = undefined));
  }
}
export interface Account {
  readonly sub: string;
  email: string;
  verified: boolean;
  name: string;
}
export interface Session {
  readonly sid: string;
  readonly account: Account;
  authTime: number;
  second: boolean;
  // The second factor was a passkey or a security key.
  resistant?: boolean;
  over: boolean;
}
interface Refresh {
  readonly session: Session;
  readonly client: string;
  state: "current" | "used" | "revoked";
}
interface Code {
  readonly session: Session;
  readonly nonce: string;
  readonly challenge: string;
  readonly redirect: string;
  used: boolean;
}
// Somebody who signs in on another device (RFC 8628).
interface Device {
  readonly user: string;
  readonly challenge: string;
  session?: Session;
  over?: "access_denied" | "expired_token";
}
interface Signer {
  readonly kid: string;
  readonly alg: string;
  readonly key: CryptoKey;
  readonly jwk: JWK;
}
interface Party {
  readonly id: string;
  readonly key: KeyObject;
}
export interface Parties {
  readonly web: Party;
  readonly api: Party;
  // May register clients for programs, and nothing else.
  readonly registrar: Party;
  // May change accounts, and nothing else.
  readonly operator?: Party;
  // A public client on a command line. Whoever runs it signs in on another device.
  readonly device?: string;
}
// A client that was registered for a program. It proves itself with a secret or with its own key.
interface Program {
  readonly id: string;
  readonly name: string;
  readonly secret?: string;
  readonly key?: KeyObject;
  readonly ticket: string;
}
export type Issuer = Awaited<ReturnType<typeof issuer>>;
export const account = (extra: Partial<Account> = {}): Account => ({
  sub: randomUUID(),
  email: randomUUID() + "@example.test",
  verified: true,
  name: "Ama Mensah",
  ...extra,
});
// Every place in a text where a signed token begins, or its claims. Both are JSON, so in base64url they
// start with "eyJ". Random values contain these three letters too, so a member's name has to follow.
export const tokens = (text: string) =>
  [...text.matchAll(/(?=(eyJ[\w-]+))/g)]
    .map((m) => Buffer.from(m[1]!, "base64url").toString("latin1"))
    .filter((json) => /^\{"\w+":/.test(json));
export async function issuer(parties: Parties, clock = new Clock()) {
  const { web, api, registrar, operator, device } = parties;
  const codes = new Map<string, Code>(),
    devices = new Map<string, Device>(),
    refreshes = new Map<string, Refresh>(),
    sessions = new Map<string, Session>(),
    programs = new Map<string, Program>();
  // Every token that somebody got by signing in, and by renewing.
  const issued: string[] = [];
  const count = { keys: 0, token: 0, introspection: 0, logout: 0, registered: 0, changes: 0 };
  const directory = new Directory();
  // What the next answers look like.
  const state = {
    down: false,
    slow: 0,
    mixed: undefined as Session | undefined,
    // Whom an access token names as the client it was issued to.
    client: undefined as string | undefined,
    // Runs after a client was registered and before the answer that says so.
    registered: undefined as (() => Promise<void>) | undefined,
    // The connection breaks at this request to the administration interface, counted from now: before
    // the provider sees it, or after it was carried out.
    lost: undefined as { at: number; readonly when: "before" | "after" } | undefined,
    // Runs before a request to the administration interface is carried out.
    changing: undefined as ((what: string) => Promise<void> | void) | undefined,
    // The administration interface does not know the operator's token any more, once.
    forgotten: false,
  };
  async function signer(alg: string): Promise<Signer> {
    const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
    const kid = randomUUID();
    const jwk = { ...(await exportJWK(publicKey)), kid, alg, use: "sig" };
    return { kid, alg, key: privateKey, jwk };
  }
  let signing = await signer("ES256");
  let published = [signing.jwk];
  const server = createServer((req, res) => {
    const send = ([status, body, location]: Answer) => {
      res.writeHead(status, {
        "content-type": "application/json",
        ...(location ? { location } : {}),
      });
      res.end(body && JSON.stringify(body));
    };
    void (async () => {
      if (state.down) return void req.socket.destroy();
      if (state.slow) await new Promise((r) => setTimeout(r, state.slow));
      if (!req.url!.startsWith("/admin" + path))
        return send(await answer(req.url!.slice(path.length), req));
      const when = state.lost && --state.lost.at === 0 ? state.lost.when : undefined;
      if (when === "before") return void req.socket.destroy();
      const made = await change(req);
      if (when === "after") return void req.socket.destroy();
      send(made);
    })().catch(() => send([500, { error: "server_error" }]));
  });
  const path = "/realms/test";
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const url = origin + path;
  const endpoint = (name: string) => url + "/protocol/openid-connect/" + name;
  const registrations = "/clients-registrations/openid-connect";

  async function answer(at: string, req: IncomingMessage): Promise<[number, object?]> {
    if (at === "/.well-known/openid-configuration")
      return [
        200,
        {
          issuer: url,
          authorization_endpoint: endpoint("auth"),
          token_endpoint: endpoint("token"),
          introspection_endpoint: endpoint("token/introspect"),
          device_authorization_endpoint: endpoint("auth/device"),
          end_session_endpoint: endpoint("logout"),
          registration_endpoint: url + registrations,
          jwks_uri: endpoint("certs"),
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["ES256", "RS256"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["private_key_jwt", "client_secret_basic"],
          authorization_response_iss_parameter_supported: true,
        },
      ];
    if (at === "/protocol/openid-connect/certs") {
      count.keys++;
      return [200, { keys: published }];
    }
    if (at.startsWith(registrations)) return registration(at.slice(registrations.length + 1), req);
    const form = new URLSearchParams(await read(req));
    if (device && form.get("client_id") === device) return elsewhere(at, form);
    const caller = await client(form, req.headers.authorization);
    if (!caller) return [401, { error: "invalid_client" }];
    if (at === "/protocol/openid-connect/token/introspect") {
      count.introspection++;
      return [200, { active: caller === api.id && (await live(form.get("token") ?? "")) }];
    }
    if (
      at === "/protocol/openid-connect/token" &&
      form.get("grant_type") === "client_credentials"
    ) {
      // The operator's token is for the administration interface and opens nothing else.
      const aud = caller === operator?.id ? origin : api.id;
      return aud === origin || caller === registrar.id || programs.has(caller)
        ? [
            200,
            { access_token: await program(caller, { aud }), expires_in: 300, token_type: "Bearer" },
          ]
        : [401, { error: "unauthorized_client" }];
    }
    if (caller !== web.id) return [401, { error: "unauthorized_client" }];
    if (at === "/protocol/openid-connect/logout") {
      count.logout++;
      const held = refreshes.get(form.get("refresh_token") ?? "");
      if (!held) return [400, { error: "invalid_grant" }];
      held.session.over = true;
      return [204];
    }
    if (at !== "/protocol/openid-connect/token") return [404, { error: "not_found" }];
    count.token++;
    if (form.get("grant_type") === "authorization_code") {
      const code = codes.get(form.get("code") ?? "");
      const digest = createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url");
      if (
        !code ||
        code.used ||
        code.session.over ||
        digest !== code.challenge ||
        form.get("redirect_uri") !== code.redirect
      )
        return [400, { error: "invalid_grant" }];
      code.used = true;
      return [200, await grant(code.session, web.id, code.nonce)];
    }
    const held = refreshes.get(form.get("refresh_token") ?? "");
    if (!held || held.session.over || held.client !== caller || held.state === "revoked")
      return [400, { error: "invalid_grant" }];
    if (held.state === "used") {
      // Somebody has a copy, so nothing that came from this token works any more.
      for (const r of refreshes.values()) if (r.session === held.session) r.state = "revoked";
      return [400, { error: "invalid_grant" }];
    }
    held.state = "used";
    return [200, await grant(held.session, caller)];
  }
  // The command gets two codes: one to ask with, and one that the person sees on both devices.
  async function elsewhere(at: string, form: URLSearchParams): Promise<[number, object?]> {
    if (at === "/protocol/openid-connect/auth/device") {
      if (form.get("code_challenge_method") !== "S256" || form.get("acr_values") !== "phr")
        return [400, { error: "invalid_request" }];
      const code = randomUUID(),
        user = code.slice(0, 8).toUpperCase();
      devices.set(code, { user, challenge: form.get("code_challenge")! });
      const page = url + "/device";
      return [
        200,
        {
          device_code: code,
          user_code: user,
          verification_uri: page,
          verification_uri_complete: page + "?user_code=" + user,
          expires_in: 600,
          interval: 0.02,
        },
      ];
    }
    const asked = devices.get(form.get("device_code") ?? "");
    const digest = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      at !== "/protocol/openid-connect/token" ||
      form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:device_code" ||
      asked?.challenge !== digest
    )
      return [400, { error: "invalid_grant" }];
    if (asked.over) return [400, { error: asked.over }];
    if (!asked.session) return [400, { error: "authorization_pending" }];
    devices.delete(form.get("device_code")!);
    return [200, await grant(asked.session, device!)];
  }
  // The administration interface takes a token of the operator only, and one for that interface.
  async function change(req: IncomingMessage): Promise<Answer> {
    count.changes++;
    const claims = await verified(req.headers.authorization?.replace(/^Bearer /, "") ?? "");
    if (state.forgotten || !operator || claims?.azp !== operator.id || claims.aud !== origin) {
      state.forgotten = false;
      return [401, { error: "HTTP 401 Unauthorized" }];
    }
    const body = await read(req);
    const url = new URL(req.url!.slice(("/admin" + path).length), origin);
    await state.changing?.(req.method! + " " + url.pathname);
    return directory.answer(req.method!, url, body ? JSON.parse(body) : undefined);
  }
  // What the person does on the page that the command named.
  function confirm(user: string, what: Session | NonNullable<Device["over"]>) {
    const asked = [...devices.values()].find((d) => d.user === user);
    if (!asked) throw Error("No such code");
    if (typeof what === "string") asked.over = what;
    else asked.session = what;
  }
  // OpenID Connect dynamic registration, and removing a client with the token it came with.
  async function registration(id: string, req: IncomingMessage): Promise<[number, object?]> {
    const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
    if (req.method === "DELETE") {
      if (programs.get(id)?.ticket !== token) return [401, { error: "invalid_token" }];
      programs.delete(id);
      revoked.add(id);
      return [204];
    }
    const claims = await verified(token);
    if (req.method !== "POST" || claims?.azp !== registrar.id)
      return [401, { error: "invalid_token" }];
    const asked = JSON.parse(await read(req)) as {
      client_name: string;
      grant_types: string[];
      token_endpoint_auth_method: string;
      jwks?: { keys: JWK[] };
    };
    if (asked.grant_types.join() !== "client_credentials") return [400, { error: "invalid" }];
    const jwk = asked.jwks?.keys[0];
    const made: Program = {
      id: randomUUID(),
      name: asked.client_name,
      ticket: randomUUID(),
      ...(asked.token_endpoint_auth_method === "private_key_jwt"
        ? { key: createPublicKey({ key: { ...jwk }, format: "jwk" }) }
        : { secret: randomUUID() }),
    };
    programs.set(made.id, made);
    count.registered++;
    await state.registered?.();
    return [
      201,
      {
        client_id: made.id,
        ...(made.secret ? { client_secret: made.secret } : {}),
        registration_client_uri: url + registrations + "/" + made.id,
        registration_access_token: made.ticket,
      },
    ];
  }
  async function read(req: IncomingMessage) {
    let body = "";
    for await (const part of req) body += String(part);
    return body;
  }
  // private_key_jwt with the issuer as its audience, which is what the realm asks for, or the
  // secret of a program.
  async function client(form: URLSearchParams, authorization?: string) {
    const basic = /^Basic (.+)$/.exec(authorization ?? "")?.[1];
    if (basic) {
      const [id = "", secret] = Buffer.from(basic, "base64").toString().split(":");
      return secret && programs.get(id)?.secret === secret ? id : undefined;
    }
    const own = [web, api, registrar, ...(operator ? [operator] : [])];
    const keys = own.map(({ id, key }) => ({ id, key: createPublicKey(key) }));
    for (const { id, key } of programs.values()) if (key) keys.push({ id, key });
    for (const { id, key } of keys)
      try {
        await jwtVerify(form.get("client_assertion") ?? "", key, {
          issuer: id,
          subject: id,
          audience: url,
          requiredClaims: ["jti", "exp"],
        });
        return id;
      } catch {
        continue;
      }
    return undefined;
  }
  async function verified(token: string) {
    try {
      const at = { currentDate: new Date(clock.now()) };
      return (await jwtVerify(token, await currentKey(token), at)).payload;
    } catch {
      return undefined;
    }
  }
  async function live(token: string) {
    const claims = await verified(token);
    if (!claims) return false;
    if (claims.sid === undefined) return !revoked.has(String(claims.azp));
    return sessions.get(String(claims.sid))?.over === false;
  }
  const revoked = new Set<string>();
  const keys = new Map<string, CryptoKey>();
  async function currentKey(token: string) {
    const { kid } = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString()) as {
      kid: string;
    };
    return keys.get(kid)!;
  }
  // Remembers the public half of every key, as a provider does until the last token is over.
  async function remember(s: Signer) {
    keys.set(s.kid, (await importJWK(s.jwk, s.alg)) as CryptoKey);
  }
  await remember(signing);
  const sign = (claims: Record<string, unknown>, header: Record<string, unknown> = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: signing.alg, kid: signing.kid, typ: "JWT", ...header })
      .sign(signing.key, { crit: { later: true } });
  const claims = (s: Session, client: string) => ({
    iss: url,
    sub: s.account.sub,
    azp: client,
    sid: s.sid,
    jti: randomUUID(),
    iat: clock.seconds,
    exp: clock.seconds + 300,
    auth_time: s.authTime,
    acr: s.resistant ? "phr" : s.second ? "mfa" : "pwd",
    amr: s.resistant ? ["pwd", "hwk"] : s.second ? ["pwd", "otp"] : ["pwd"],
    email: s.account.email,
    email_verified: s.account.verified,
    name: s.account.name,
  });
  const access = (s: Session, client = web.id, extra: Record<string, unknown> = {}) =>
    sign({ ...claims(s, client), aud: api.id, typ: "Bearer", scope: "openid", ...extra });
  async function grant(s: Session, client: string, nonce?: string) {
    const refresh = randomUUID();
    refreshes.set(refresh, { session: s, client, state: "current" });
    const made = {
      access_token: await access(state.mixed ?? s, state.client ?? client),
      expires_in: 300,
      refresh_expires_in: 1800,
      refresh_token: refresh,
      token_type: "Bearer",
      id_token: await sign({
        ...claims(s, client),
        aud: client,
        typ: "ID",
        ...(nonce ? { nonce } : {}),
      }),
      session_state: s.sid,
      scope: "openid email profile",
    };
    issued.push(made.access_token, made.id_token, made.refresh_token);
    return made;
  }
  // A person proves who they are. The session stays the same while the browser keeps it.
  function session(who: Account, { second = false } = {}): Session {
    const s = { sid: randomUUID(), account: who, authTime: clock.seconds, second, over: false };
    sessions.set(s.sid, s);
    return s;
  }
  // What happens on the provider's pages. It answers with the address the browser is sent back to.
  // less: the provider lets somebody through with less than it was asked for.
  function visit(
    location: string,
    who: Account | Session,
    { second = false, status = "", less = false } = {},
  ) {
    const asked = new URL(location),
      q = asked.searchParams;
    if (asked.href.split("?")[0] !== endpoint("auth")) throw Error("Not the sign-in address");
    if (q.get("client_id") !== web.id || q.get("response_type") !== "code") throw Error("client");
    if (q.get("code_challenge_method") !== "S256" || !q.get("scope")?.includes("openid"))
      throw Error("PKCE");
    const known = "sid" in who && !who.over;
    let s = "sid" in who ? who : session(who, { second });
    if (!known && "sid" in who) s = session(who.account, { second });
    // Asked for again, or for more: the person proves it now.
    const asks = less ? null : q.get("acr_values");
    if (q.get("prompt") === "login" || (asks === "mfa" && !s.second) || asks === "phr") {
      s.authTime = clock.seconds;
      s.second ||= asks !== null || second;
      s.resistant ||= asks === "phr";
    }
    const code = randomUUID();
    codes.set(code, {
      session: s,
      nonce: q.get("nonce")!,
      challenge: q.get("code_challenge")!,
      redirect: q.get("redirect_uri")!,
      used: false,
    });
    const back = new URL(q.get("redirect_uri")!);
    back.search = new URLSearchParams({
      state: q.get("state")!,
      session_state: s.sid,
      iss: url,
      code,
      ...(status ? { kc_action: q.get("kc_action")!, kc_action_status: status } : {}),
    }).toString();
    return { session: s, url: back.pathname + back.search };
  }
  // The person gives up, or the provider's own page was open for too long.
  function abandon(location: string, error = "access_denied", description?: string) {
    const q = new URL(location).searchParams;
    const back = new URL(q.get("redirect_uri")!);
    back.search = new URLSearchParams({
      error,
      ...(description ? { error_description: description } : {}),
      state: q.get("state")!,
      iss: url,
    }).toString();
    return back.pathname + back.search;
  }
  const notice = (
    about: { sid?: string; sub?: string },
    extra: Record<string, unknown> = {},
    typ = "logout+jwt",
  ) =>
    sign(
      {
        iss: url,
        aud: web.id,
        iat: clock.seconds,
        exp: clock.seconds + 120,
        jti: randomUUID(),
        typ: "Logout",
        events: { "http://schemas.openid.net/event/backchannel-logout": {} },
        ...about,
        ...extra,
      },
      { typ },
    );
  // A program's own token has no session.
  const program = (client: string, extra: Record<string, unknown> = {}) =>
    sign({
      iss: url,
      sub: createHash("sha256").update(client).digest("hex").slice(0, 32),
      azp: client,
      client_id: client,
      aud: api.id,
      typ: "Bearer",
      jti: randomUUID(),
      iat: clock.seconds,
      exp: clock.seconds + 300,
      amr: [],
      ...extra,
    });
  // New tokens are signed with a new key. The former one stays published unless it leaked.
  async function rotate({ alg = "ES256", drop = false } = {}) {
    signing = await signer(alg);
    await remember(signing);
    published = drop ? [signing.jwk] : [signing.jwk, ...published];
  }
  return {
    url,
    clock,
    count,
    state,
    account,
    session,
    access,
    program,
    programs,
    revoked,
    directory,
    grant,
    issued,
    visit,
    confirm,
    abandon,
    notice,
    rotate,
    sign,
    claims,
    keys: () => ({ keys: published }),
    signer: () => signing,
    async close() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
