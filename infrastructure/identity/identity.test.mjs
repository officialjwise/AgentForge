// Fast checks of the identity configuration. They need neither Docker nor a running Keycloak.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base32, totp } from "./totp.mjs";
const dir = mkdtempSync(join(tmpdir(), "af-identity-"));
process.env.AGENTFORGE_DEV_HOME = dir;
const { home, parse, publicJwk, secrets, users } = await import("./store.mjs");
const { configDigest, providerState, realms, substitute } = await import("./provision.mjs");
const { variables } = await import("./cli.mjs");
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
      assert.ok(c.publicClient || c.key, at + " needs a key");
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
  assert.equal(staff.clients[0].attributes["minimum.acr.value"], "mfa");
  assert.ok(staff.users.every((u) => u.mfa));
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
test("the digest follows the file, the keys and the provider credentials", () => {
  const s = secrets();
  const [customer] = realms();
  const digest = configDigest(customer, variables, s);
  assert.equal(configDigest(customer, variables, s), digest);
  assert.notEqual(configDigest(customer, { ...variables, WEB_ORIGIN: "http://x" }, s), digest);
  const other = { ...s, KC_GOOGLE_CLIENT_ID: "a", KC_GOOGLE_CLIENT_SECRET: "b" };
  assert.notEqual(configDigest(customer, variables, other), digest);
  assert.throws(() => substitute("${NOPE}", {}), /NOPE/);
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
