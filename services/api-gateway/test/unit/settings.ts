// What a process says about its settings before it starts. No message may repeat a value.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import test from "node:test";
import {
  ceremonies,
  configuration,
  problems,
  reason,
  staff,
  verify,
} from "../../src/config/config";
import { variables, type Name, type Variable } from "../../src/config/variables";
const key = () =>
  generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64url");
const live: Record<string, string> = {
  NODE_ENV: "production",
  WEB_ORIGIN: "https://app.example.com",
  OIDC_ISSUER: "https://id.example.com/realms/customers",
  ADMIN_ORIGIN: "https://admin.example.com",
  STAFF_OIDC_ISSUER: "https://id.example.com/realms/staff",
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "587",
  SMTP_SECURITY: "starttls",
  MAIL_FROM: "no-reply@example.com",
};
for (const [name, v] of Object.entries(variables) as [string, Variable][])
  if (v.source === "generated")
    live[name] = v.kind === "key" ? key() : randomBytes(32).toString("hex");

test("a server needs its own settings, and says at once which ones are missing", () => {
  const bare = { NODE_ENV: "production" };
  const identity = ["OIDC_ISSUER", "OIDC_CLIENT_KEY", "OIDC_API_KEY", "OIDC_REGISTRAR_KEY"];
  assert.deepEqual(problems(bare, "api"), [
    "WEB_ORIGIN",
    "PG_APP_PASSWORD",
    "NATS_APP_PASSWORD",
    "CURSOR_SECRET",
    "SESSION_SECRET",
    "MAIL_SECRET",
    "APPROVAL_SECRET",
    ...identity,
  ]);
  const sender = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURITY", "MAIL_FROM"];
  const passwords = ["PG_RELAY_PASSWORD", "NATS_RELAY_PASSWORD"];
  const staff = ["ADMIN_ORIGIN", "STAFF_OIDC_ISSUER"];
  const operators = [
    "MAIL_SECRET",
    "OIDC_ISSUER",
    "OIDC_OPERATOR_KEY",
    ...staff,
    "STAFF_OIDC_OPERATOR_KEY",
    "STAFF_MAIL_SECRET",
  ];
  assert.deepEqual(problems(bare, "relay"), [...passwords, ...sender, ...operators]);
  assert.deepEqual(problems({ ...bare, MAIL_DELIVERY: "off" }, "relay"), [
    ...passwords,
    ...operators,
  ]);
  assert.deepEqual(problems(bare, "admin"), [
    "WEB_ORIGIN",
    "PG_ADMIN_PASSWORD",
    "OIDC_ISSUER",
    ...staff,
    "STAFF_OIDC_CLIENT_KEY",
    "STAFF_OIDC_API_KEY",
    "STAFF_SESSION_SECRET",
    "STAFF_CURSOR_SECRET",
    "STAFF_MAIL_SECRET",
  ]);
  assert.deepEqual(problems(bare, "migrate"), [
    "PG_OWNER_PASSWORD",
    "NATS_OWNER_PASSWORD",
    ...staff,
    "STAFF_MAIL_SECRET",
  ]);
  // Only its own password, which nobody else needs to know, and the secret with which it seals what an approver
  // is shown.
  assert.deepEqual(problems(bare, "policy"), ["PG_POLICY_PASSWORD", "APPROVAL_SECRET"]);
  const { PG_POLICY_PASSWORD: _, ...without } = live;
  for (const service of ["api", "admin", "relay", "migrate"] as const) {
    verify(live, service);
    verify(without, service);
  }
  verify(live, "policy");
  assert.throws(() => verify(without, "policy"), /PG_POLICY_PASSWORD/);
  // Whoever has an older .env reads which value is missing and what adds it.
  const { APPROVAL_SECRET: __, ...old } = live;
  for (const service of ["api", "policy"] as const)
    assert.throws(
      () => verify(old, service),
      (e: Error) => /^Invalid.*APPROVAL_SECRET.*pnpm setup:dev/.test(reason(e, "Failed")),
    );
  for (const service of ["admin", "relay", "migrate"] as const) verify(old, service);
});
// A transaction may wait for three calls, and each of them for as long as TIMEOUT_MS allows.
test("the database does not end a transaction while a call that it waits for may still answer", () => {
  const idle = (settings: Record<string, string>) =>
    (["app", "relay", "owner"] as const).map(
      (role) =>
        configuration({ ...live, ...settings }, role).db.idle_in_transaction_session_timeout,
    );
  assert.deepEqual(idle({}), [10000, 10000, 10000]);
  assert.deepEqual(idle({ SHUTDOWN_MS: "1000" }), [8000, 8000, 8000]);
  assert.deepEqual(idle({ TIMEOUT_MS: "5000" }), [20000, 20000, 20000]);
});
test("what is wrong is named, whatever it is, and its value never is", () => {
  const wrong: [Name, string, ("api" | "admin" | "relay" | "migrate")?][] = [
    ["AF_STAGE", "qa"],
    ["AF_STAGE", "development"],
    ["API_PORT", "0"],
    ["API_PORT", "65536"],
    ["API_PORT", "3001x"],
    ["WEB_ORIGIN", "http://app.example.com"],
    ["WEB_ORIGIN", "https://app.example.com/"],
    ["WEB_ORIGIN", "https://user:private@app.example.com"],
    ["OIDC_ISSUER", "http://id.example.com/realms/customers"],
    ["OIDC_ISSUER", "not a url"],
    ["SESSION_SECRET", "too-short"],
    ["SESSION_SECRET", "a".repeat(31) + " "],
    ["OIDC_CLIENT_KEY", "A".repeat(180)],
    ["OIDC_USER_CLIENTS", "forge-web,forge-web"],
    ["AUTH_PROVIDERS", "password,facebook"],
    ["AUTH_SELF_REGISTRATION", "yes"],
    ["TRUST_PROXY", "all"],
    ["SMTP_PORT", "smtp", "relay"],
    ["STREAM_AGE_S", "2592001", "migrate"],
    ["ADMIN_PORT", "0", "admin"],
    ["ADMIN_ORIGIN", "http://admin.example.com", "admin"],
    // An authenticator app can be talked out of somebody, so a server accepts a passkey only.
    ["STAFF_FACTOR", "second_factor", "admin"],
    ["STAFF_FACTOR", "password", "admin"],
    ["COOLING_OFF_MINUTES", "0", "admin"],
    ["EMERGENCY_ACCESS_MINUTES", "soon", "admin"],
    ["RECOVERY_WAIT_MINUTES", "-1", "migrate"],
    ["COOLING_OFF_MINUTES", "7.5", "admin"],
    ["EMERGENCY_ACCESS_MINUTES", "0", "admin"],
    ["RECOVERY_WAIT_MINUTES", "0", "migrate"],
    // More than the column in the database can hold, which is the same for all three.
    ["COOLING_OFF_MINUTES", "32768", "admin"],
    ["EMERGENCY_ACCESS_MINUTES", "32768", "admin"],
    ["RECOVERY_WAIT_MINUTES", "32768", "migrate"],
    ["RECOVERY_CONTACTS", "ada", "migrate"],
    ["RECOVERY_CONTACTS", "ada@contacts.example.test;kofi@contacts.example.test", "migrate"],
    ["RECOVERY_CONTACTS", "ada@contacts.example.test,ADA@contacts.example.test", "migrate"],
    ["RECOVERY_CONTACTS", "Ada <ada@contacts.example.test>", "migrate"],
    [
      "RECOVERY_CONTACTS",
      Array.from({ length: 21 }, (_, i) => `p${i}@contacts.example.test`).join(","),
      "migrate",
    ],
    ["RECOVERY_ANCHOR", "A".repeat(60), "migrate"],
    ["AUDIT_ANCHOR_FILE", "anchors.jsonl", "relay"],
  ];
  for (const [name, value, service = "api"] of wrong) {
    const env = { ...live, [name]: value };
    assert.deepEqual(problems(env, service), [name], value);
    assert.throws(
      () => verify(env, service),
      (e: Error) => !e.message.includes(value) && !e.message.includes(live[name] ?? "\n"),
    );
  }
});
test("no two secrets are the same", () => {
  const twice = { ...live, MAIL_SECRET: live.SESSION_SECRET };
  assert.deepEqual(problems(twice, "api"), ["MAIL_SECRET"]);
  // Two processes know this one, so it opens nothing else in either of them.
  for (const other of [
    "SESSION_SECRET",
    "CURSOR_SECRET",
    "MAIL_SECRET",
    "PG_APP_PASSWORD",
  ] as const)
    assert.deepEqual(
      problems({ ...live, APPROVAL_SECRET: live[other] }, "api"),
      ["APPROVAL_SECRET"],
      other,
    );
  assert.deepEqual(problems({ ...live, APPROVAL_SECRET: live.PG_POLICY_PASSWORD }, "policy"), [
    "APPROVAL_SECRET",
  ]);
  assert.deepEqual(problems({ ...live, OIDC_API_KEY: live.OIDC_CLIENT_KEY }, "api"), [
    "OIDC_API_KEY",
  ]);
});
test("customers and staff share neither a realm nor a host", () => {
  const realm = { ...live, STAFF_OIDC_ISSUER: live.OIDC_ISSUER };
  assert.deepEqual(problems(realm, "admin"), ["STAFF_OIDC_ISSUER"]);
  // A browser sends a cookie to every port of its host.
  const host = { ...live, ADMIN_ORIGIN: live.WEB_ORIGIN + ":8443" };
  assert.deepEqual(problems(host, "admin"), ["ADMIN_ORIGIN"]);
});
test("what the owner has not decided is no mistake, and has no value either", () => {
  const open = [
    "COOLING_OFF_MINUTES",
    "EMERGENCY_ACCESS_MINUTES",
    "RECOVERY_WAIT_MINUTES",
    "RECOVERY_ANCHOR",
    "RECOVERY_CONTACTS",
  ];
  for (const name of open) assert.equal(variables[name as Name].source, "decision");
  // Not in production, and not in development either.
  for (const stage of [
    { NODE_ENV: "development", AF_STAGE: "development" },
    { AF_STAGE: "staging" },
    { AF_STAGE: "production" },
  ]) {
    const env = { ...live, ...stage };
    assert.deepEqual(staff(env).decided, { cooling_off: undefined, emergency_access: undefined });
    const { wait, anchor, contacts } = ceremonies(env);
    assert.deepEqual([wait, anchor, contacts], [undefined, undefined, undefined], stage.AF_STAGE);
  }
  assert.equal(staff({ ...live, COOLING_OFF_MINUTES: "7" }).decided.cooling_off, 7);
  const named = {
    ...live,
    RECOVERY_CONTACTS: "ada@contacts.example.test,b@contacts.example.test",
  };
  assert.deepEqual(ceremonies(named).contacts, [
    "ada@contacts.example.test",
    "b@contacts.example.test",
  ]);
});
test("other errors are not printed, because they could repeat a secret", () => {
  assert.equal(reason(Error("password authentication failed for x"), "Failed"), "Failed");
  assert.equal(
    reason(Error("Invalid configuration for A, B"), "Failed"),
    "Invalid configuration for A, B. On a developer's computer, pnpm setup:dev adds what is missing. See docs/setup/environment-variables.md",
  );
});
