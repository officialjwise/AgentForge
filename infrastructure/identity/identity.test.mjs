// Fast checks of the identity configuration. They need neither Docker nor a running Keycloak.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { differences } from "./themes/sync.mjs";
import { base32, totp } from "./totp.mjs";
const dir = mkdtempSync(join(tmpdir(), "af-identity-"));
process.env.AGENTFORGE_DEV_HOME = dir;
const { home, parse, publicJwk, secrets, users } = await import("./store.mjs");
const { configDigest, providerState, realms, snapshot, substitute, undeclared } =
  await import("./provision.mjs");
const { recipients, variables } = await import("./cli.mjs");
test.after(() => rmSync(dir, { recursive: true, force: true }));

test("generated credentials are private, complete and never replaced", () => {
  const first = secrets();
  assert.equal(statSync(home).mode & 0o777, 0o700);
  assert.equal(statSync(join(home, "identity.env")).mode & 0o777, 0o600);
  assert.deepEqual(secrets(), first);
  // A file from an earlier version keeps its values and gains only what is new.
  const text = readFileSync(join(home, "identity.env"), "utf8");
  writeFileSync(join(home, "identity.env"), text.replace(/^OIDC_REGISTRAR_KEY=.*\n/m, ""));
  const again = secrets();
  assert.notEqual(again.OIDC_REGISTRAR_KEY, undefined);
  assert.notEqual(again.OIDC_REGISTRAR_KEY, first.OIDC_REGISTRAR_KEY);
  assert.equal(again.KC_ADMIN_PASSWORD, first.KC_ADMIN_PASSWORD);
  assert.deepEqual(parse("A=1\n# B=2\n C=3=4 "), { A: "1", C: "3=4" });
});
test("realm files hold no credential and no external address", () => {
  for (const name of ["customer-realm.json", "staff-realm.json"]) {
    const text = readFileSync(new URL(name, import.meta.url), "utf8");
    assert.doesNotMatch(text, /"(secret|value|privateKey|clientSecret|password)"\s*:/i);
    for (const [address] of text.matchAll(/[\w.-]+@[\w.-]+/g)) assert.match(address, /\.test$/);
  }
});
test("every client keeps the security settings that must never vary", () => {
  for (const realm of realms())
    for (const c of realm.clients) {
      const at = realm.realm + " " + c.clientId;
      assert.equal(c.implicitFlowEnabled, false, at);
      assert.equal(c.directAccessGrantsEnabled, false, at + " must not take passwords");
      assert.equal(c.fullScopeAllowed, false, at);
      if (c.clientId === "_system")
        // Without a key it can prove nothing, and it has no way to sign anybody in either.
        assert.deepEqual(
          [c.clientAuthenticatorType, c.standardFlowEnabled, c.serviceAccountsEnabled],
          ["client-jwt", false, false],
          at,
        );
      else assert.ok(c.publicClient || c.key, at + " needs a key");
      if (c.standardFlowEnabled)
        assert.equal(c.attributes["pkce.code.challenge.method"], "S256", at);
      for (const uri of c.redirectUris) assert.doesNotMatch(uri, /\*/, at + " redirect wildcard");
      if (c.attributes["post.logout.redirect.uris"])
        assert.doesNotMatch(c.attributes["post.logout.redirect.uris"], /\*|\+/, at);
      assert.deepEqual(c.optionalScopes, [], at);
    }
});
test("the two realms share no client, audience or account", () => {
  const [customer, staff] = realms();
  const audiences = (r) =>
    r.scopes.flatMap((s) => s.mappers.map((m) => m.config["included.custom.audience"]));
  const shared = (a, b) => a.filter((x) => x && b.includes(x));
  assert.deepEqual(shared(audiences(customer), audiences(staff)), []);
  assert.deepEqual(
    shared(
      customer.clients.map((c) => c.clientId),
      staff.clients.map((c) => c.clientId),
    ),
    [],
  );
  assert.deepEqual(
    shared(
      customer.users.map((u) => u.email),
      staff.users.map((u) => u.email),
    ),
    [],
  );
  assert.deepEqual(staff.identityProviders, [], "staff never sign in through Google or GitHub");
  assert.equal(staff.settings.registrationAllowed, false);
  assert.ok(staff.users.every((u) => u.mfa));
});
test("staff need a passkey, and only a developer's machine asks for less", () => {
  const least = (vars) => {
    const { clients } = substitute(realms()[1], vars);
    const of = ({ attributes: a }) => [a["default.acr.values"], a["minimum.acr.value"]];
    return Object.fromEntries(clients.flatMap((c) => (of(c)[1] ? [[c.clientId, of(c)]] : [])));
  };
  const { STAFF_MINIMUM_ACR: here, ...elsewhere } = variables;
  assert.equal(here, "mfa");
  const strict = {
    "forge-admin-console": ["phr", "phr"],
    "forge-admin-ceremony": ["phr", "phr"],
  };
  assert.deepEqual(least(elsewhere), strict);
  assert.deepEqual(least(variables), { ...strict, "forge-admin-console": [here, here] });
});
test("a realm that switches Keycloak's own client off brings the one that stands in for it", () => {
  for (const { realm, clients, disabledClients = [] } of realms())
    assert.equal(
      clients.some((c) => c.clientId === "_system"),
      disabledClients.includes("account"),
      realm,
    );
});
test("each of Keycloak's own clients is kept on purpose or switched off, for staff all of them", () => {
  const own = ["account", "account-console", "admin-cli", "security-admin-console"];
  const [customer, staff] = realms();
  for (const { realm, builtInClients, disabledClients } of [customer, staff])
    assert.deepEqual([...builtInClients, ...disabledClients].sort(), own, realm);
  // On the account page customers see and end what is connected to their account.
  assert.deepEqual(customer.builtInClients, ["account", "account-console"]);
  assert.deepEqual(staff.builtInClients, []);
});
test("a client that no realm file names is found, and a program's client is known by its name", () => {
  const [customer, staff] = realms();
  const program = { name: "svc_01j00000000000000000000000", serviceAccountsEnabled: true };
  const live = [
    { clientId: "forge-web" },
    { clientId: "account" },
    { clientId: "realm-management", bearerOnly: true },
    { clientId: "left-over", enabled: false },
    { clientId: "a", ...program },
    { clientId: "b", ...program, standardFlowEnabled: true },
    { clientId: "c", ...program, directAccessGrantsEnabled: true },
    { clientId: "d", ...program, name: "svc_something" },
    { clientId: "added-by-hand" },
  ].map((c) => ({ enabled: true, ...c }));
  assert.deepEqual(undeclared(customer, live), ["b", "c", "d", "added-by-hand"]);
  // Staff have no programs, and an application of the customers does not belong here either.
  assert.deepEqual(undeclared(staff, live), ["forge-web", "a", "b", "c", "d", "added-by-hand"]);
});
test("refresh tokens rotate and cannot be replayed in either realm", () => {
  for (const { settings, realm } of realms()) {
    assert.equal(settings.revokeRefreshToken, true, realm);
    assert.equal(settings.refreshTokenMaxReuse, 0, realm);
    assert.ok(settings.accessTokenLifespan <= 300, realm);
    assert.equal(settings.bruteForceProtected, true, realm);
  }
});
test("external sign-in is off without credentials and never links by address alone", () => {
  const [customer] = realms();
  for (const p of customer.identityProviders) {
    assert.equal(p.trustEmail, false);
    assert.equal(p.firstBrokerLoginFlowAlias, "first broker login");
    assert.equal(p.storeToken, false);
  }
  assert.deepEqual(providerState("google", {}), { state: "not_configured" });
  assert.deepEqual(providerState("google", { KC_GOOGLE_CLIENT_ID: "x" }), {
    state: "incomplete",
    missing: "KC_GOOGLE_CLIENT_SECRET",
  });
  assert.deepEqual(providerState("github", { KC_GITHUB_CLIENT_SECRET: "x" }), {
    state: "incomplete",
    missing: "KC_GITHUB_CLIENT_ID",
  });
  assert.equal(
    providerState("github", { KC_GITHUB_CLIENT_ID: "a", KC_GITHUB_CLIENT_SECRET: "b" }).state,
    "configured",
  );
});
test("the mail catcher takes .test addresses and exactly those the owner names", () => {
  const takes = (list, address) => new RegExp(recipients(list)).test(address);
  const own = " Ama.K+try@example.com, esi@example.org";
  for (const address of ["max.member@northwind.test", "x@staff.agentforge.test"])
    for (const list of ["", own]) assert.ok(takes(list, address), address);
  for (const address of ["ama.k+try@example.com", "esi@example.org"]) {
    assert.ok(takes(own, address), address);
    assert.ok(!takes("", address), address);
  }
  for (const address of ["amaxk+try@example.com", "wesi@example.org", "esi@example.org.net"])
    assert.ok(!takes(own, address), address);
  for (const list of ["example.com", "a@b", "a@example.com|.*", "a@example.com b@example.com"])
    assert.throws(() => recipients(list), /DEV_MAIL_ADDRESSES/, list);
});
test("the digest follows the file, the keys and the provider credentials", () => {
  const s = secrets();
  const [customer] = realms();
  const digest = configDigest(customer, variables, s);
  assert.equal(configDigest(customer, variables, s), digest);
  assert.notEqual(configDigest(customer, { ...variables, WEB_ORIGIN: "http://x" }, s), digest);
  const other = { ...s, KC_GOOGLE_CLIENT_ID: "a", KC_GOOGLE_CLIENT_SECRET: "b" };
  assert.notEqual(configDigest(customer, variables, other), digest);
  assert.throws(() => substitute("${NOPE}", {}), /NOPE/);
  assert.equal(substitute("${NOPE:-its own}", {}), "its own");
  assert.equal(substitute("${NOPE:-its own}", { NOPE: "given" }), "given");
});
test("a restart that only changes the order of a list changed nothing, and any other change shows", async () => {
  const mapper = (id, value) => ({ id, name: "m-" + id, config: { value, "claim.name": id } });
  const realm = () => ({
    "": {
      realm: "r",
      eventsListeners: ["jboss-logging", "email"],
      supportedLocales: ["en", "fr"],
      webAuthnPolicySignatureAlgorithms: ["ES256", "RS256"],
    },
    "/clients": [
      { id: "c1", clientId: "web", redirectUris: ["/a", "/b"], attributes: { x: "1" } },
      { id: "c2", clientId: "cli", redirectUris: [], attributes: {} },
    ],
    "/users": [
      { id: "u1", username: "one", enabled: true },
      { id: "u2", username: "two", enabled: true },
    ],
    "/groups": [
      { id: "g1", name: "north", subGroups: [{ name: "a" }, { name: "b" }] },
      { id: "g2", name: "south", subGroups: [] },
    ],
    "/client-scopes": [
      {
        id: "s1",
        name: "api",
        attributes: { "gui.order": "1" },
        protocolMappers: [mapper("aud", "x"), mapper("org", "y")],
      },
      { id: "s2", name: "email" },
    ],
    "/identity-provider/instances": [
      { alias: "one", enabled: true, config: { scope: "openid" } },
      { alias: "two", enabled: false, config: {} },
    ],
    "/authentication/flows": [
      { alias: "browser", topLevel: true },
      { alias: "reset", topLevel: true },
    ],
    "/authentication/flows/browser/executions": [
      { id: "e1", requirement: "REQUIRED", index: 0 },
      { id: "e2", requirement: "ALTERNATIVE", index: 1 },
    ],
    "/authentication/flows/reset/executions": [{ id: "e3", requirement: "REQUIRED", index: 0 }],
  });
  const parts = async (change = () => {}) => {
    const live = realm();
    change(live);
    const get = async (path) => {
      const answer = live[path.slice("/r".length).split("?")[0]];
      assert.ok(answer, path);
      return structuredClone(answer);
    };
    return (await snapshot({ get }, "r")).parts;
  };
  // The parts that differ, with the names in them.
  const before = await parts();
  const changed = async (change) => {
    const now = await parts(change);
    return Object.keys(before).flatMap((part) =>
      typeof before[part] === "string"
        ? before[part] === now[part]
          ? []
          : [part]
        : [...new Set([...Object.keys(before[part]), ...Object.keys(now[part])])]
            .filter((name) => before[part][name] !== now[part][name])
            .map((name) => part + " " + name),
    );
  };

  // The order of everything that has none.
  const lists = [
    (r) => r[""].eventsListeners,
    (r) => r[""].supportedLocales,
    (r) => r["/clients"],
    (r) => r["/clients"][0].redirectUris,
    (r) => r["/users"],
    (r) => r["/groups"],
    (r) => r["/groups"][0].subGroups,
    (r) => r["/client-scopes"],
    (r) => r["/client-scopes"][0].protocolMappers,
    (r) => r["/identity-provider/instances"],
    (r) => r["/authentication/flows"],
    (r) => r["/authentication/flows/browser/executions"],
  ];
  const turn = (r) => lists.map((list) => list(r)).forEach((found) => found.reverse());
  for (const list of lists)
    assert.deepEqual(await changed((r) => list(r).reverse()), [], `${list}`);
  assert.deepEqual(await parts(turn), before);

  // A change of what is in it, also when the order changed as well.
  const scope = (r) => r["/client-scopes"].find((s) => s.name === "api");
  for (const [change, ...where] of [
    [(r) => (scope(r).id = "s3"), "scopes api"],
    [(r) => (scope(r).description = "new"), "scopes api"],
    [(r) => (scope(r).attributes["gui.order"] = "2"), "scopes api"],
    [(r) => (scope(r).protocolMappers[1].config.value = "z"), "scopes api"],
    [(r) => scope(r).protocolMappers.pop(), "scopes api"],
    [(r) => scope(r).protocolMappers.push(mapper("more", "z")), "scopes api"],
    [(r) => scope(r).protocolMappers.push(mapper("org", "y")), "scopes api"],
    [(r) => r["/client-scopes"].pop(), "scopes email"],
    [(r) => r["/client-scopes"].push({ id: "s3", name: "more" }), "scopes more"],
    [(r) => (scope(r).name = "other"), "scopes api", "scopes other"],
    [(r) => (r["/clients"][0].redirectUris[1] = "/c"), "clients"],
    [(r) => (r["/users"][0].enabled = false), "users"],
    [(r) => (r["/groups"][0].subGroups[1].name = "c"), "groups north"],
    [(r) => (r["/identity-provider/instances"][1].enabled = true), "providers two"],
    [(r) => (r["/authentication/flows/browser/executions"][1].index = 2), "flows browser"],
    [(r) => (r[""].eventsListeners = ["jboss-logging"]), "settings"],
    // Here the first one is the one preferred.
    [(r) => r[""].webAuthnPolicySignatureAlgorithms.reverse(), "settings"],
  ]) {
    assert.deepEqual(await changed(change), where, `${change}`);
    const both = (r) => (change(r), turn(r));
    assert.deepEqual(await changed(both), where, `${change}, and the order`);
  }
});
test("public keys carry no private part, and codes match RFC 6238", () => {
  const jwk = publicJwk(secrets().OIDC_CLIENT_KEY);
  assert.deepEqual(Object.keys(jwk).sort(), ["alg", "crv", "kid", "kty", "use", "x", "y"]);
  assert.equal(totp("12345678901234567890", 59000), "287082");
  assert.equal(totp("12345678901234567890", 1111111109000), "081804");
  assert.equal(base32("foobar"), "MZXW6YTBOI");
});
test("every synthetic account has a credential; only enrolled ones have a second factor", () => {
  const files = realms();
  const stored = users(files);
  assert.equal(statSync(join(home, "users.json")).mode & 0o777, 0o600);
  for (const { realm, users: list } of files)
    for (const u of list) {
      assert.match(stored[realm][u.email].password, /^.{24}$/);
      assert.equal(!!stored[realm][u.email].totp, !!u.mfa);
    }
});
test("a passkey used at the second step is enough where a passkey is required, and nothing else is", () => {
  // Keycloak counts a sub-flow whose only step was skipped as failed. The last step makes it succeed.
  const find = (steps, flow) =>
    steps.flatMap((s) => (s.flow === flow ? [s] : s.steps ? find(s.steps, flow) : []));
  const staff = realms().find((r) => r.realm === "agentforge-staff");
  const [flow] = find(staff.flows[0].steps, "phishing-resistant");
  assert.deepEqual(
    flow.steps.map((s) => [s.authenticator ?? s.flow, s.requirement]),
    [
      ["conditional-level-of-authentication", "REQUIRED"],
      ["passkey", "CONDITIONAL"],
      ["no-passkey", "CONDITIONAL"],
      ["allow-access-authenticator", "REQUIRED"],
    ],
  );
  // Both look whether a passkey was used in this sign-in. The second one looks again after the first.
  const [, passkey, none] = flow.steps;
  for (const { steps } of [passkey, none]) {
    assert.equal(steps[0].authenticator, "conditional-credential");
    assert.deepEqual(steps[0].config, { credentials: "webauthn", included: "false" });
  }
  assert.equal(none.steps[1].authenticator, "deny-access-authenticator");
});

test("every flow a realm file names exists, and staff have no recovery codes", () => {
  for (const { realm, flows, identityProviders } of realms()) {
    const names = new Set(["first broker login"]);
    const collect = (top, steps) => {
      for (const s of steps)
        if (s.flow) {
          names.add(top + " " + s.flow);
          collect(top, s.steps);
        }
    };
    for (const f of flows) {
      names.add(f.alias);
      collect(f.alias, f.steps);
    }
    for (const p of identityProviders)
      for (const alias of [p.firstBrokerLoginFlowAlias, p.postBrokerLoginFlowAlias])
        assert.ok(names.has(alias), `${realm}: ${p.alias} names the missing flow ${alias}`);
    for (const [, alias] of JSON.stringify(flows).matchAll(/"flow_to_check":"([^"]+)"/g))
      assert.ok(names.has(alias), `${realm}: a condition names the missing flow ${alias}`);
  }
  const [customer, staff] = realms();
  assert.match(JSON.stringify(customer.flows), /auth-recovery-authn-code-form/);
  assert.doesNotMatch(JSON.stringify([staff.flows, staff.requiredActions]), /recovery/i);
});

const themes = fileURLToPath(new URL("themes/", import.meta.url));
const read = (path) => readFileSync(themes + path, "utf8");
const properties = (path) =>
  Object.fromEntries(
    read(path)
      .split("\n")
      .filter((line) => /^[^#\s][^=]*=/.test(line))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
const files = readdirSync(themes, { recursive: true }).filter((f) =>
  [".ftl", ".css", ".properties"].includes(extname(f)),
);
test("each realm selects its own theme, built on the shared one", () => {
  assert.deepEqual(differences(), []);
  const chosen = realms().map(({ settings }) => settings.loginTheme);
  assert.deepEqual(chosen, ["agentforge-customer", "agentforge-staff"]);
  for (const name of chosen)
    assert.equal(properties(name + "/login/theme.properties").parent, "agentforge");
  assert.equal(properties("agentforge/login/theme.properties").parent, "keycloak.v2");
  // Staff have no account page. The one of the customers stays Keycloak's, except for what it says to
  // somebody who would lose their only way to sign in.
  assert.deepEqual(
    realms().map(({ settings }) => settings.accountTheme),
    ["agentforge-customer", undefined],
  );
  assert.equal(properties("agentforge-customer/account/theme.properties").parent, "keycloak.v3");
  assert.deepEqual(properties("agentforge-customer/account/messages/messages_en.properties"), {
    federatedIdentityRemovingLastProviderMessage:
      "This is your only way to sign in. Add a password or connect another account first.",
    unLinkError: "{{error}}",
  });
});
test("a sign-in never adds a way to sign in for staff, and says what to do instead", () => {
  // A step that asks for a factor lets whoever has none set one up on the spot, unless a condition
  // beside it leaves the step out. With such a step a password would be enough to become somebody.
  const staff = realms()[1];
  const words = properties("agentforge-staff/login/messages/messages_en.properties");
  const factors = ["auth-otp-form", "webauthn-authenticator"];
  let refusals = 0;
  const look = (steps) => {
    if (steps.some((s) => factors.includes(s.authenticator)))
      assert.ok(
        steps.some(
          (s) => s.authenticator === "conditional-user-configured" && s.requirement === "REQUIRED",
        ),
      );
    for (const s of steps) {
      if (s.steps) look(s.steps);
      if (s.authenticator !== "deny-access-authenticator") continue;
      refusals++;
      assert.ok(words[s.config.denyErrorMessage], s.config.denyErrorMessage);
      assert.ok(words[s.config.denyErrorMessage + "Title"]);
    }
  };
  look(staff.flows[0].steps);
  assert.equal(refusals, 2);
  // What a link of the relay asks for. Keycloak brings more, and a page could ask for each by name.
  const { requiredActions, otherRequiredActions } = staff;
  assert.deepEqual(
    [requiredActions, otherRequiredActions],
    [["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register"], "disabled"],
  );
});
test("theme files load nothing from elsewhere and print no unchecked markup", () => {
  assert.ok(files.length > 25);
  for (const file of files) {
    // The names of the two markup languages look like addresses, but nothing is loaded from them.
    const text = read(file)
      .replaceAll("http://www.w3.org/2000/svg", "")
      .replaceAll("http://www.w3.org/1999/xhtml", "");
    assert.doesNotMatch(
      text,
      /(?:https?:)?\/\/[\w-]+\.[\w.-]+\//,
      file + " names an outside address",
    );
    for (const line of text.split("\n").filter((l) => l.includes("?no_esc")))
      assert.match(line, /kcSanitize\(|\$\{heading\b/, file + ": " + line.trim());
  }
});
test("a provider's mark stands on its button only, and Google's button follows Google's rules", () => {
  const where = files.filter((f) => /github-invertocat|google-g\.svg/.test(read(f)));
  assert.deepEqual(where, ["agentforge/login/social-providers.ftl"]);
  const css = read("agentforge/login/resources/css/agentforge.css");
  const rule = (selector) => css.split(selector + " {")[1]?.split("}")[0] ?? "";
  const button = '.provider-btn[data-provider="google"]';
  const [dark, light] = [button, 'html[data-theme="light"] ' + button].map(rule);
  for (const value of ["#8e918f", "#131314", "#e3e3e3", '"Google Sans"', "500", "10px", "0 12px"])
    assert.ok(dark.includes(value), "dark: " + value);
  for (const value of ["#747775", "#ffffff", "#1f1f1f"])
    assert.ok(light.includes(value), "light: " + value);
});
test("messages never tell whether an account exists or is locked", () => {
  const all = { ...properties("agentforge/login/messages/messages_en.properties") };
  const same = (...keys) =>
    assert.equal(new Set(keys.map((k) => all[k] ?? k)).size, 1, keys.join());
  same(
    "invalidUserMessage",
    "invalidUsernameMessage",
    "invalidUsernameOrEmailMessage",
    "invalidPasswordMessage",
    "accountTemporarilyDisabledMessage",
    "accountPermanentlyDisabledMessage",
  );
  same(
    "invalidTotpMessage",
    "accountTemporarilyDisabledMessageTotp",
    "accountPermanentlyDisabledMessageTotp",
  );
  same(
    "expiredActionMessage",
    "expiredActionTokenNoSessionMessage",
    "expiredActionTokenSessionExistsMessage",
  );
  // MessageFormat drops a single straight apostrophe and everything it quotes.
  for (const file of files.filter((f) => f.includes("messages_")))
    for (const [key, value] of Object.entries(properties(file)))
      assert.doesNotMatch(value.replaceAll("''", ""), /'/, `${file}: ${key}`);
});
test("what the connect page says a provider shares belongs to the scopes it is asked for", () => {
  // Whoever changes a scope in customer-realm.json changes the words of that page as well.
  const asked = { google: "openid email profile", github: "read:user user:email" };
  const [customer] = realms();
  assert.deepEqual(
    Object.fromEntries(
      customer.identityProviders.map((p) => [p.providerId, p.config.defaultScope]),
    ),
    asked,
  );
  const words = properties("agentforge/login/messages/messages_en.properties");
  for (const kind of Object.keys(asked))
    for (const key of ["afConnectShared", "afConnectNotShared"])
      assert.ok(words[`${key}.${kind}`], `${key}.${kind}`);
});
test("the wait for another email counts down and then gives the link back", () => {
  let now = 0;
  let jobs = [];
  const heard = [];
  const listeners = {};
  const element = (attributes = {}) => ({
    attributes,
    textContent: "",
    getAttribute: (name) => attributes[name] ?? null,
    setAttribute: (name, value) => (attributes[name] = value),
    removeAttribute: (name) => delete attributes[name],
    classList: { toggle: (name, on) => (attributes[name] = on) },
  });
  const words = element();
  const box = {
    ...element({ role: "status" }),
    dataset: {
      afCooldown: "3",
      afMany: "Wait # seconds.",
      afOne: "Wait 1 second.",
      afOver: "Now.",
    },
    querySelector: () => words,
    after: () => undefined,
  };
  const link = element({ href: "/again" });
  const start = () =>
    runInNewContext(read("agentforge/login/resources/js/cooldown.js"), {
      performance: { now: () => now },
      setTimeout: (run, ms) => jobs[jobs.push({ run, at: now + ms }) - 1],
      clearTimeout: (job) => (jobs = jobs.filter((j) => j !== job)),
      document: {
        addEventListener: (name, listener) => (listeners[name] = listener),
        removeEventListener: (name) => delete listeners[name],
        querySelector: () => box,
        getElementById: () => link,
        // The text a screen reader hears.
        createElement: () => ({
          ...element(),
          set textContent(text) {
            if (text) heard.push(text);
          },
        }),
      },
    });
  const pass = (ms) => {
    const until = now + ms;
    for (;;) {
      const [next] = jobs.filter((j) => j.at <= until).sort((a, b) => a.at - b.at);
      if (!next) break;
      jobs = jobs.filter((j) => j !== next);
      now = next.at;
      next.run();
    }
    now = until;
  };
  const shown = () => [words.textContent, link.attributes.href, link.attributes["aria-disabled"]];

  start();
  listeners.DOMContentLoaded();
  assert.deepEqual(shown(), ["Wait 3 seconds.", undefined, "true"]);
  pass(999);
  assert.equal(words.textContent, "Wait 3 seconds.");
  pass(2);
  assert.equal(words.textContent, "Wait 2 seconds.");
  pass(1000);
  assert.deepEqual(shown(), ["Wait 1 second.", undefined, "true"]);
  pass(1000);
  assert.deepEqual(shown(), ["Now.", "/again", undefined]);
  // The seconds in between are to be seen, not to be read out.
  assert.deepEqual(heard, ["Wait 3 seconds.", "Now."]);

  // A tab in the background, where timers are late, is right as soon as somebody looks at it.
  jobs = [];
  start();
  listeners.DOMContentLoaded();
  now += 60_000;
  listeners.visibilitychange();
  assert.deepEqual(shown(), ["Now.", "/again", undefined]);
  assert.equal(listeners.visibilitychange, undefined);
});
test("every adapted template says where it comes from", () => {
  const recorded = Object.keys(JSON.parse(read("upstream.json")).templates);
  const own = files.filter((f) => /^agentforge\/login\/.*\.ftl$/.test(f)).map((f) => f.slice(11));
  assert.deepEqual(own.filter((f) => !recorded.includes(f)).sort(), ["login/icons.ftl"]);
  for (const f of recorded) assert.match(read("agentforge/" + f), /Keycloak 26\.8\.4/, f);
});
