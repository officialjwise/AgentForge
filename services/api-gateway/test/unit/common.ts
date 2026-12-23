// The small helpers that every secret, every limit and every cookie goes through.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { cookie, cookies, expired } from "../../src/common/cookies";
import { Vault } from "../../src/common/crypto";
import { Limiter } from "../../src/common/limiter";
const secret = () => randomBytes(32).toString("base64url");

test("a sealed value", async (t) => {
  const former = secret(),
    vault = new Vault([former]),
    value = { to: "ama@example.test", values: { count: 3, name: "Zoë 🙂", none: null } },
    sealed = vault.seal("mail", "row-1", value);
  const open = (at = vault, purpose = "mail", context = "row-1", bytes = sealed) =>
    at.open(purpose, context, bytes);
  await t.test("opens where it belongs and nowhere else", () => {
    assert.deepEqual(open(), value);
    assert.equal(open(vault, "login"), undefined);
    assert.equal(open(vault, "mail", "row-2"), undefined);
    assert.equal(open(new Vault([secret()])), undefined);
    assert.throws(() => new Vault([]), /^Error: No secret$/);
  });
  await t.test("shows neither its content nor that two are the same", () => {
    assert.notDeepEqual(vault.seal("mail", "row-1", value), sealed);
    for (const text of ["ama", "count", "Zoë"]) assert.ok(!sealed.includes(text), text);
  });
  await t.test("does not open when one bit is different or a byte is missing or added", () => {
    for (let i = 0; i < sealed.length; i++) {
      const altered = Buffer.from(sealed);
      altered[i]! ^= 1 << (i % 8);
      assert.equal(open(vault, "mail", "row-1", altered), undefined, "byte " + i);
      assert.equal(open(vault, "mail", "row-1", sealed.subarray(0, i)), undefined, "cut at " + i);
    }
    const longer = Buffer.concat([sealed, Buffer.alloc(1)]);
    assert.equal(open(vault, "mail", "row-1", longer), undefined);
  });
  await t.test("can be read until its secret is taken out of the list", () => {
    const next = secret(),
      both = new Vault([next, former]);
    assert.deepEqual(open(both), value);
    // New values already need the new secret.
    const newer = both.seal("mail", "row-1", value);
    assert.equal(open(vault, "mail", "row-1", newer), undefined);
    assert.deepEqual(open(new Vault([next]), "mail", "row-1", newer), value);
    assert.equal(open(new Vault([next])), undefined);
  });
});

test("a code that shows a value came from us", () => {
  const former = secret(),
    vault = new Vault([former]),
    mac = vault.mac("csrf", "session", "ab", "c");
  assert.match(mac, /^[\w-]{43}$/);
  assert.equal(vault.mac("csrf", "session", "ab", "c"), mac);
  assert.ok(vault.verify("csrf", mac, "session", "ab", "c"));
  // Another purpose, and the same text divided in another way.
  assert.ok(!vault.verify("cursor", mac, "session", "ab", "c"));
  assert.ok(!vault.verify("csrf", mac, "session", "a", "bc"));
  assert.ok(!vault.verify("csrf", mac, "session", "ab"));
  for (const wrong of ["", mac.slice(1), mac + "A", "x".repeat(10000)])
    assert.ok(!vault.verify("csrf", wrong, "session", "ab", "c"));
  const both = new Vault([secret(), former]);
  assert.ok(both.verify("csrf", mac, "session", "ab", "c"));
  assert.notEqual(both.mac("csrf", "session", "ab", "c"), mac);
  assert.ok(!new Vault([secret()]).verify("csrf", mac, "session", "ab", "c"));
});

test("a limit per minute", () => {
  let now = 1e12;
  const limiter = new Limiter(3, () => now, 2);
  const wait = (key: string, times = 1) => {
    let last = 0;
    for (let i = 0; i < times; i++) last = limiter.hit(key);
    return last;
  };
  assert.equal(wait("a", 3), 0);
  assert.equal(wait("a"), 60);
  // One caller's limit does not touch another's.
  assert.equal(wait("b", 3), 0);
  now += 59001;
  assert.equal(wait("a"), 1);
  // Never "wait 0 seconds" for a request that was refused.
  now += 998;
  assert.equal(wait("a"), 1);
  now += 1;
  assert.equal(wait("a", 3), 0);
  // A request can count for more than one.
  assert.equal(limiter.hit("b", 3), 0);
  assert.equal(limiter.hit("b"), 60);
  // A clock that was set back starts a new minute instead of a wait of hours.
  now -= 7200000;
  assert.equal(wait("b", 3), 0);
  // Only two callers are remembered. The one whose minute started first is forgotten.
  assert.equal(wait("a", 4), 60);
  assert.equal(wait("c"), 0);
  assert.equal(wait("a"), 60);
  assert.equal(wait("b", 3), 0);
});

test("cookies", () => {
  const read = (header?: string) => {
    const headers = header === undefined ? {} : { cookie: header };
    return Object.fromEntries(cookies({ headers }));
  };
  const written = cookie("af_session", "abc_DEF-1.2", 90.9);
  assert.equal(
    written,
    "__Host-af_session=abc_DEF-1.2; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=90",
  );
  assert.deepEqual(read(written.split(";")[0]), { af_session: "abc_DEF-1.2" });
  // Without a lifetime it ends with the browser, and a lifetime that has passed ends it now.
  assert.ok(!cookie("af_session", "a").includes("Max-Age"));
  assert.match(cookie("af_session", "a", -5), /; Max-Age=0$/);
  assert.match(expired("af_session"), /^__Host-af_session=; .*; Max-Age=0$/);
  for (const value of ["", "a b", "a;b", "a,b", "a\r\nSet-Cookie: x=y", 'a"', "ü"])
    assert.throws(() => cookie("af_session", value), /^Error: Cookie value$/);
  // Another application on the same machine can set the other names.
  assert.deepEqual(read("af_session=1; __Secure-af_session=2; __host-af_session=3"), {});
  assert.deepEqual(read(" __Host-a=1;__Host-b = 2=3 ; broken; =x; __Host-c="), {
    a: "1",
    b: "2=3",
    c: "",
  });
  // Two of the same name: nobody can say which one is ours.
  assert.deepEqual(read("__Host-a=1; __Host-a=2; __Host-b=3"), { a: "", b: "3" });
  assert.deepEqual(read("__Host-a=1; __Host-a=2; __Host-a=1"), { a: "" });
  assert.deepEqual(read("__Host-a=" + "x".repeat(16384)), {});
  assert.deepEqual(read(), {});
  assert.deepEqual(read(""), {});
});
