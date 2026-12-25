import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogue, check, entry } from "../src/catalogue.ts";
import { variableTypes } from "../src/format.ts";
import { senders } from "../src/keycloak.ts";
import { fill } from "../src/render.ts";
import { samples } from "../src/samples.ts";
import { templates } from "../src/templates.ts";
import { families } from "../src/tokens.ts";

const designed = catalogue.filter((e) => e.status !== "design_only");
const placeholders = (s: string) => [...s.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!);

test("EM-001 to EM-032 are all there, and every key is unique", () => {
  const ids = new Set(catalogue.map((e) => e.id));
  for (let n = 1; n <= 32; n++) assert.ok(ids.has("EM-" + String(n).padStart(3, "0")), "EM " + n);
  assert.equal(new Set(catalogue.map((e) => e.key)).size, catalogue.length);
});
test("every entry is complete and uses the agreed words", () => {
  for (const e of catalogue) {
    assert.match(e.id, /^EM-\d{3}$/);
    // The mail queue accepts the same pattern.
    assert.match(e.key, /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/);
    assert.ok(e.key.length <= 80);
    assert.ok(e.family in families, e.key);
    assert.ok(["customer", "staff"].includes(e.audience), e.key);
    assert.ok(["account", "security", "link"].includes(e.sensitivity), e.key);
    assert.ok(["active", "prepared", "design_only"].includes(e.status), e.key);
    for (const field of ["name", "purpose", "recipient", "owner", "trigger", "subject", "preview"])
      assert.ok(e[field as "name"].trim(), e.key + " " + field);
    // Whatever is not sent says what it waits for.
    assert.equal(e.status === "active", e.dependency === undefined, e.key);
    for (const v of e.variables) assert.ok(variableTypes.includes(v.type), e.key + " " + v.name);
    assert.equal(new Set(e.variables.map((v) => v.name)).size, e.variables.length, e.key);
  }
});
test("a message with a link says so, and only then", () => {
  // These links lead to a page of the application and let nobody in.
  const pages = new Set([
    "account.welcome",
    "organization.invitation_accepted",
    "team.member_added",
    "access.requested",
    "staff.recovery",
    "staff.recovery_changed",
  ]);
  pages.add("project.member_added");
  for (const e of designed)
    if (
      e.variables.some((v) => v.type === "url") &&
      !pages.has(e.key) &&
      !e.key.startsWith("approval.")
    )
      assert.equal(e.sensitivity, "link", e.key);
    else assert.notEqual(e.sensitivity, "link", e.key);
});
test("a subject or preview uses required values only, and never a link", () => {
  for (const e of catalogue)
    for (const name of [...placeholders(e.subject), ...placeholders(e.preview)]) {
      const v = e.variables.find((v) => v.name === name);
      assert.ok(v?.required, `${e.key} ${name}`);
      assert.notEqual(v.type, "url", `${e.key} ${name}`);
    }
});
test("every message that can be sent has a template and an example, and nothing else has", () => {
  const keys = designed.map((e) => e.key).sort();
  assert.deepEqual(Object.keys(templates).sort(), keys);
  assert.deepEqual(Object.keys(samples).sort(), keys);
});
test("a template uses exactly the variables its entry declares", () => {
  for (const e of designed) {
    const used = new Set<string>();
    const values = (whole: boolean) =>
      new Proxy({} as Record<string, string>, {
        get(_, name: string) {
          used.add(name);
          const v = e.variables.find((v) => v.name === name);
          assert.ok(v, `${e.key} reads ${name}, which it does not declare`);
          return v.required || whole ? (v.values?.[0] ?? "x") : undefined;
        },
      });
    const t = (sentence: string, given: Record<string, string | undefined> = {}) => {
      assert.deepEqual(placeholders(sentence).sort(), Object.keys(given).sort(), sentence);
      return fill(sentence, given);
    };
    for (const audience of ["customer", "staff"] as const)
      for (const whole of [true, false]) templates[e.key]!(values(whole), t, audience);
    assert.deepEqual([...used].sort(), e.variables.map((v) => v.name).sort(), e.key);
  }
});
test("each message has one sender: Keycloak's are exactly those its themes contain", () => {
  const keycloak = designed.filter((e) => e.owner === "keycloak").map((e) => e.key);
  assert.deepEqual([...senders.keys()].sort(), keycloak.sort());
});
test("a message names what is wrong with its values and never repeats one", () => {
  const e = entry("organization.invitation");
  const secret = "https://app.agentforge.test/auth/invitation#token=secret";
  assert.throws(
    () => check(e, { link: secret, organisation: "x" }),
    (err: Error) =>
      err.message ===
      "organization.invitation: expires_at is missing, organization is missing, role is missing, organisation is unknown",
  );
  assert.throws(() => check(entry("account.mfa_enabled"), { time: "x", method: "sms" }), {
    message: "account.mfa_enabled: method has an unknown value",
  });
  assert.throws(() => entry("account.nothing"), /Unknown message/);
});
