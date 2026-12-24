import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, randomUUID } from "node:crypto";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT, type JSONWebKeySet } from "jose";
import type { Problem } from "../../src/common/errors/problem";
import { identity } from "../../src/config/config";
import { derived } from "../../src/identity/authenticator";
import { device } from "../../src/identity/device";
import { KeySet, lifetimes } from "../../src/identity/keys";
import { localPath } from "../../src/identity/login";
import { kept, Online } from "../../src/identity/online";
import { Provider } from "../../src/identity/provider";
import { customers } from "../../src/identity/realm";
import { Tokens } from "../../src/identity/tokens";
import { fixture, quiet } from "../fixtures";
import { account, Clock, issuer } from "../issuer";
const key = (value: string) =>
  createPrivateKey({ key: Buffer.from(value, "base64url"), format: "der", type: "pkcs8" });
const parties = {
  web: { id: "forge-web", key: key(fixture.OIDC_CLIENT_KEY) },
  api: { id: "forge-api", key: key(fixture.OIDC_API_KEY) },
  registrar: { id: "forge-client-registrar", key: key(fixture.OIDC_REGISTRAR_KEY) },
};
const code = (expected: string) => (e: unknown) => {
  assert.equal((e as Problem).code, expected);
  return true;
};

test("access tokens", async (t) => {
  const idp = await issuer(parties);
  t.after(idp.close);
  const { clock } = idp;
  const realm = { issuer: idp.url, audience: "forge-api", webClient: "forge-web" };
  const keys = new KeySet(async () => idp.keys() as JSONWebKeySet, clock.now);
  const tokens = new Tokens(realm, keys, clock.now);
  const ama = account({ name: "Ama\u0000\u202e Mensah\n" }),
    session = idp.session(ama, { second: true });
  const good = { ...idp.claims(session, "forge-web"), aud: "forge-api", typ: "Bearer" };

  await t.test("what a good one says", async () => {
    const c = await tokens.access(await idp.access(session));
    assert.equal(c.subject, ama.sub);
    assert.equal(c.client, "forge-web");
    assert.equal(c.sid, session.sid);
    assert.equal(c.mfaAt, session.authTime);
    assert.equal(c.email, ama.email);
    assert.equal(c.emailVerified, true);
    // The name was sent with characters that nobody sees.
    assert.equal(c.name, "Ama Mensah");
  });
  await t.test("roles and organizations in a token are not even read", async () => {
    const c = await tokens.access(
      await idp.access(session, "forge-web", {
        realm_access: { roles: ["org_owner", "admin"] },
        groups: ["org_owner"],
        organization: randomUUID(),
      }),
    );
    assert.ok(!/org_owner|admin|organization/.test(JSON.stringify(c)));
  });
  await t.test("a password alone is one factor, whatever else the token says", async () => {
    const once = idp.session(ama);
    assert.equal((await tokens.access(await idp.access(once))).mfaAt, undefined);
    for (const extra of [{ acr: "1" }, { acr: "MFA" }, { amr: "otp" }, { amr: ["sms"] }])
      assert.equal(
        (await tokens.access(await idp.access(once, "forge-web", extra))).mfaAt,
        undefined,
        JSON.stringify(extra),
      );
    for (const extra of [{ acr: "phr" }, { amr: ["pwd", "hwk"] }])
      assert.ok((await tokens.access(await idp.access(once, "forge-web", extra))).mfaAt);
  });
  await t.test("the three algorithms, and a header that marks an access token", async () => {
    for (const alg of ["RS256", "PS256", "ES256"]) {
      await idp.rotate({ alg });
      clock.pass(31);
      assert.equal((await tokens.access(await idp.access(session))).subject, ama.sub, alg);
    }
    const { typ: _, ...unmarked } = good;
    const now = { iat: clock.seconds, exp: clock.seconds + 300 };
    const marked = await idp.sign({ ...unmarked, ...now }, { typ: "at+jwt" });
    assert.equal((await tokens.access(marked)).subject, ama.sub);
  });
  await t.test("an algorithm that was never agreed, although its key is published", async () => {
    for (const alg of ["RS512", "ES384"]) {
      await idp.rotate({ alg });
      clock.pass(31);
      const token = await idp.access(session);
      await assert.rejects(tokens.access(token), code("auth.unauthenticated"), alg);
    }
    await idp.rotate();
    clock.pass(31);
    assert.ok(await tokens.access(await idp.access(session)));
  });
  await t.test("everything else is refused, without a reason", async (t) => {
    clock.stop(t);
    const now = clock.seconds;
    const claims = { ...good, iat: now, exp: now + 300 };
    const without = (name: string) =>
      Object.fromEntries(Object.entries(claims).filter(([k]) => k !== name));
    const signer = idp.signer();
    const pem = createPublicKey({ key: signer.jwk, format: "jwk" } as never).export({
      type: "spki",
      format: "pem",
    }) as string;
    const other = await generateKeyPair("ES256", { extractable: true });
    const valid = await idp.sign(claims);
    const [head, body, signature] = valid.split(".") as [string, string, string];
    const forged = Buffer.from(JSON.stringify({ ...claims, sub: "someone-else" }));
    const cases: Record<string, string | Promise<string>> = {
      "no signature": new UnsecuredJWT(claims).encode(),
      "the algorithm none with a key name": [
        Buffer.from(JSON.stringify({ alg: "none", kid: signer.kid })).toString("base64url"),
        body,
        "",
      ].join("."),
      "the public key used as a shared secret": new SignJWT(claims)
        .setProtectedHeader({ alg: "HS256", kid: signer.kid })
        .sign(Buffer.from(pem)),
      "another issuer's key under our key's name": new SignJWT(claims)
        .setProtectedHeader({ alg: "ES256", kid: signer.kid })
        .sign(other.privateKey),
      "a key that the token brings along": new SignJWT(claims)
        .setProtectedHeader({ alg: "ES256", jwk: await exportJWK(other.publicKey) })
        .sign(other.privateKey),
      "changed claims": [head, forged.toString("base64url"), signature].join("."),
      "no key name": idp.sign(claims, { kid: undefined }),
      "an unknown critical header": idp.sign(claims, { crit: ["later"], later: true }),
      "another issuer": idp.sign({ ...claims, iss: idp.url + "/" }),
      "another audience": idp.sign({ ...claims, aud: "account" }),
      "no audience": idp.sign(without("aud")),
      "the ID token of the same sign-in": idp.sign({
        ...claims,
        aud: ["forge-web", "forge-api"],
        typ: "ID",
        nonce: "n",
      }),
      "an ID token that calls itself Bearer": idp.sign({ ...claims, nonce: "n" }),
      "a logout token": idp.notice({ sid: session.sid }, { aud: "forge-api" }),
      "a refresh token": idp.sign({ ...claims, typ: "Refresh" }),
      "no type": idp.sign(without("typ")),
      expired: idp.sign({ ...claims, iat: now - 400, exp: now - 61 }),
      "no expiry": idp.sign(without("exp")),
      "no time of issue": idp.sign(without("iat")),
      "issued in the future": idp.sign({ ...claims, iat: now + 120, exp: now + 400 }),
      "not valid yet": idp.sign({ ...claims, nbf: now + 61 }),
      "no subject": idp.sign(without("sub")),
      "an empty subject": idp.sign({ ...claims, sub: "" }),
      "no client": idp.sign(without("azp")),
      "two different clients": idp.sign({ ...claims, client_id: "forge-cli" }),
      "too long": idp.sign({ ...claims, padding: "x".repeat(8192) }),
      "not a token": "a.b.c",
    };
    for (const [name, token] of Object.entries(cases)) {
      const value = await token;
      await assert.rejects(tokens.access(value), code("auth.unauthenticated"), name);
    }
    assert.ok(await tokens.access(valid));
    // The clocks of two machines differ a little.
    assert.ok(await tokens.access(await idp.sign({ ...claims, iat: now - 400, exp: now - 50 })));
  });
  await t.test("an ID token belongs to one attempt", async () => {
    const { id_token } = await idp.grant(session, "forge-web", "first");
    assert.equal((await tokens.identity(id_token, "first")).sid, session.sid);
    await assert.rejects(tokens.identity(id_token, "second"), code("auth.unauthenticated"));
    const access = await idp.access(session);
    await assert.rejects(tokens.identity(access, "first"), code("auth.unauthenticated"));
  });
  await t.test("a notice that a session ended", async () => {
    const { sid } = session;
    assert.equal((await tokens.logout(await idp.notice({ sid }))).sid, sid);
    assert.equal((await tokens.logout(await idp.notice({ sub: ama.sub }))).subject, ama.sub);
    for (const [name, token] of Object.entries({
      "an ID token": (await idp.grant(session, "forge-web", "n")).id_token,
      "another kind of token": await idp.notice({ sid }, {}, "JWT"),
      "a nonce": await idp.notice({ sid }, { nonce: "n" }),
      "another event": await idp.notice({ sid }, { events: { other: {} } }),
      "no event": await idp.notice({ sid }, { events: undefined }),
      nobody: await idp.notice({}),
      "no ID": await idp.notice({ sid }, { jti: undefined }),
      "another client": await idp.notice({ sid }, { aud: "forge-cli" }),
      old: await idp.notice({ sid }, { iat: clock.seconds - 500, exp: clock.seconds - 100 }),
    }))
      await assert.rejects(tokens.logout(token), code("auth.unauthenticated"), name);
  });
});

test("signing keys", async (t) => {
  const make = async (kid: string) => {
    const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
    return { privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: "ES256" } };
  };
  const first = await make("first"),
    second = await make("second");
  const state = { keys: [first.jwk], down: false, asked: 0 };
  const load = async () => {
    state.asked++;
    if (state.down) throw Error("down");
    return { keys: state.keys } as JSONWebKeySet;
  };
  const fresh = () => {
    const clock = new Clock();
    Object.assign(state, { keys: [first.jwk], down: false, asked: 0 });
    return { clock, keys: new KeySet(load, clock.now) };
  };
  const header = (kid: string) => ({ alg: "ES256", kid });

  await t.test("are fetched once, however many requests wait for them", async () => {
    const { clock, keys } = fresh();
    await Promise.all(Array.from({ length: 50 }, () => keys.find(header("first"))));
    clock.pass(lifetimes.fresh / 1000 - 1);
    await keys.find(header("first"));
    assert.equal(state.asked, 1);
    clock.pass(2);
    await keys.find(header("first"));
    assert.equal(state.asked, 2);
  });
  await t.test("a new key is found at once, and an invented one costs one request", async () => {
    const { clock, keys } = fresh();
    await keys.find(header("first"));
    clock.pass(31);
    state.keys = [second.jwk, first.jwk];
    await keys.find(header("second"));
    assert.equal(state.asked, 2);
    for (let i = 0; i < 100; i++) await assert.rejects(keys.find(header("invented-" + i)));
    assert.equal(state.asked, 2);
    clock.pass(31);
    await Promise.all(
      Array.from({ length: 100 }, (_, i) => assert.rejects(keys.find(header("more-" + i)))),
    );
    assert.equal(state.asked, 3);
  });
  await t.test("a new key is found right after a fetch for something else, too", async () => {
    const { clock, keys } = fresh();
    // A new realm: the provider makes the key when it signs the first token.
    state.keys = [];
    assert.equal(await keys.healthy(), true);
    state.keys = [first.jwk];
    await Promise.all(Array.from({ length: 50 }, () => keys.find(header("first"))));
    assert.equal(state.asked, 2);
    // Whoever invents keys gets no more fetches because somebody else asks for the state.
    for (let i = 0; i < 20; i++) {
      clock.pass(16);
      await keys.healthy();
      await assert.rejects(keys.find(header("invented-" + i)));
    }
    // In 320 seconds: ten for the invented keys, and at most ten for the state.
    assert.ok(state.asked <= 22, String(state.asked));
  });
  await t.test("a fetch from before the new key does not count as a look for it", async () => {
    const { clock, keys } = fresh();
    await keys.find(header("first"));
    clock.pass(31);
    const check = keys.healthy();
    state.keys = [second.jwk, first.jwk];
    assert.ok(await keys.find(header("second")));
    assert.deepEqual([await check, state.asked], [true, 3]);
  });
  await t.test("a token has to name its key, even if there is only one", async () => {
    const { keys } = fresh();
    assert.ok(await keys.find(header("first")));
    await assert.rejects(keys.find({ alg: "ES256" }));
    assert.equal(state.asked, 1);
  });
  await t.test("a withdrawn key stops working when the keys are read again", async () => {
    const { clock, keys } = fresh();
    await keys.find(header("first"));
    state.keys = [second.jwk];
    clock.pass(lifetimes.fresh / 1000 + 1);
    await assert.rejects(keys.find(header("first")));
  });
  await t.test(
    "during an outage the last ones work for an hour, and then nothing does",
    async () => {
      const { clock, keys } = fresh();
      await keys.find(header("first"));
      state.down = true;
      clock.pass(lifetimes.usable / 1000 - 5);
      await keys.find(header("first"));
      assert.equal(await keys.healthy(), false);
      clock.pass(6);
      await assert.rejects(keys.find(header("first")), code("dependency.unavailable"));
      state.down = false;
      clock.pass(2);
      await keys.find(header("first"));
      assert.equal(await keys.healthy(), true);
    },
  );
  await t.test("a health check notices an outage by itself", async () => {
    const { clock, keys } = fresh();
    assert.equal(await keys.healthy(), true);
    state.down = true;
    assert.equal(await keys.healthy(), true);
    clock.pass(31);
    assert.equal(await keys.healthy(), false);
    const { asked } = state;
    for (let i = 0; i < 20; i++) await keys.healthy();
    assert.equal(state.asked, asked);
  });
  await t.test("a sign-in finds the provider again as soon as it is back", async () => {
    const { clock, keys } = fresh();
    // Nobody has asked yet, so nothing speaks against it.
    assert.deepEqual([await keys.reachable(), state.asked], [true, 0]);
    await keys.healthy();
    state.down = true;
    clock.pass(31);
    assert.deepEqual([await keys.healthy(), state.asked], [false, 2]);
    for (let i = 0; i < 20; i++) assert.equal(await keys.reachable(), false);
    assert.equal(state.asked, 2);
    clock.pass(1);
    assert.deepEqual([await keys.reachable(), state.asked], [false, 3]);
    state.down = false;
    clock.pass(1);
    assert.deepEqual([await keys.reachable(), state.asked], [true, 4]);
    assert.deepEqual([await keys.healthy(), state.asked], [true, 4]);
  });
  await t.test("health checks at the same moment wait for one fetch", async () => {
    const { keys } = fresh();
    const answers = await Promise.all(Array.from({ length: 5 }, () => keys.healthy()));
    assert.deepEqual(answers, Array(5).fill(true));
    assert.equal(state.asked, 1);
  });
});

test("nothing goes to the provider unencrypted, even where its own document says so", async (t) => {
  const issuer = "https://id.example.test/realms/customers",
    document = issuer + "/.well-known/openid-configuration";
  let asked: string[] = [],
    endpoints = "";
  t.mock.method(globalThis, "fetch", async (address: string | URL | Request) => {
    asked.push(String(address));
    return Response.json({
      issuer,
      jwks_uri: endpoints + "/keys",
      token_endpoint: endpoints + "/token",
      introspection_endpoint: endpoints + "/introspect",
      end_session_endpoint: endpoints + "/logout",
    });
  });
  const realm = customers(identity({ ...fixture, OIDC_ISSUER: issuer }));
  for (endpoints of ["http://id.example.test", "http://127.0.0.1:1"]) {
    asked = [];
    const provider = new Provider(realm, quiet);
    for (const ask of [
      () => provider.keys(),
      () => provider.refresh("refresh-token"),
      () => provider.active("access-token"),
      () => provider.endSession("refresh-token"),
    ])
      await assert.rejects(ask, code("dependency.unavailable"));
    assert.deepEqual(asked, [document]);
  }
  endpoints = "https://keys.example.test";
  asked = [];
  await new Provider(realm, quiet).keys();
  assert.deepEqual(asked, [document, endpoints + "/keys"]);
});

test("asking whether a session is still there", async (t) => {
  const make = (size?: number) => {
    const clock = new Clock();
    const state = { asked: 0, answer: true as boolean | undefined };
    const online = new Online(
      async () => {
        state.asked++;
        if (state.answer === undefined) throw Error("down");
        return state.answer;
      },
      clock.now,
      size,
    );
    return { clock, state, online };
  };
  await t.test("yes is remembered for 30 seconds", async () => {
    const { clock, state, online } = make();
    assert.equal(await online.active("a"), true);
    state.answer = false;
    clock.pass(kept.active / 1000 - 1);
    assert.equal(await online.active("a"), true);
    clock.pass(2);
    assert.equal(await online.active("a"), false);
    // The target for a revocation is one minute.
    assert.ok(kept.active <= 30_000);
  });
  await t.test("no is final", async () => {
    const { clock, state, online } = make();
    state.answer = false;
    await online.active("a");
    state.answer = true;
    clock.pass(86400);
    assert.equal(await online.active("a"), false);
    assert.equal(state.asked, 1);
  });
  await t.test("an outage is not an answer, and it is not asked again at once", async () => {
    const { clock, state, online } = make();
    state.answer = undefined;
    assert.equal(await online.active("a"), undefined);
    assert.equal(await online.active("a"), undefined);
    assert.equal(state.asked, 1);
    clock.pass(kept.unknown / 1000 + 1);
    state.answer = true;
    assert.equal(await online.active("a"), true);
    state.answer = undefined;
    await assert.rejects(online.fresh("a"));
  });
  await t.test("one request for many at once, and a bounded memory", async () => {
    const { state, online } = make(10);
    await Promise.all(Array.from({ length: 50 }, () => online.active("a")));
    assert.equal(state.asked, 1);
    for (let i = 0; i < 100; i++) await online.active("t" + i);
    const { answers } = online as unknown as { answers: Map<string, unknown> };
    assert.equal(answers.size, 10);
    // What is remembered cannot be used as a token.
    assert.ok(![...answers.keys()].some((k) => k.includes("t9")));
  });
});

test("where a browser may be sent after a sign-in", () => {
  const origin = "https://app.example.test";
  for (const [value, expected] of [
    [undefined, "/"],
    ["/", "/"],
    ["/projects", "/projects"],
    ["/projects?tab=open#top", "/projects?tab=open#top"],
    ["/a/../b", "/b"],
    ["/apiary", "/apiary"],
    ["/search?q=//example.org", "/search?q=//example.org"],
  ] as const)
    assert.equal(localPath(value, origin), expected);
  for (const value of [
    "",
    "projects",
    "//example.org",
    "/\\example.org",
    "\\\\example.org",
    "/\t/example.org",
    "/ /example.org",
    "https://example.org",
    "https:example.org",
    "javascript:alert(1)",
    "/.//example.org",
    "/a/..//example.org",
    "/api/v1/auth/login",
    "/API/v1/auth/login",
    "/api",
    "/x/../api/v1/me",
    "/" + "a".repeat(1024),
  ])
    assert.throws(
      () => localPath(value, origin),
      (e) => {
        assert.equal((e as Problem).code, "request.validation_failed", value);
        return true;
      },
      value,
    );
});

test("a device label contains only words of ours", () => {
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
  for (const [agent, label] of [
    [mac + " Chrome/143.0.0.0 Safari/537.36", "Chrome on macOS"],
    [mac + " Chrome/143.0.0.0 Safari/537.36 Edg/143.0", "Edge on macOS"],
    [mac + " Version/19.0 Safari/605.1.15", "Safari on macOS"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0", "Firefox on Linux"],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605 CriOS/143 Mobile Safari/604",
      "Chrome on iPhone",
    ],
    ["curl/8.7.1", null],
    ["<script>alert(1)</script>", null],
    [undefined, null],
    ["Chrome/1 Linux " + "x".repeat(1000), null],
  ] as const)
    assert.equal(device(agent), label);
});

test("a program without a row has a stable ID", () => {
  const a = derived("https://id.example.test svc-provisioner");
  assert.equal(a, derived("https://id.example.test svc-provisioner"));
  assert.notEqual(a, derived("https://id.example.test svc-other"));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
