// What a process says about its settings before it starts. No message may repeat a value.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import test from "node:test";
import { problems, reason, verify } from "../../src/config/config";
import { variables, type Name, type Variable } from "../../src/config/variables";
const key = () =>
  generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64url");
const live: Record<string, string> = {
  NODE_ENV: "production",
  WEB_ORIGIN: "https://app.example.com",
  OIDC_ISSUER: "https://id.example.com/realms/customers",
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
    ...identity,
  ]);
  const sender = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURITY", "MAIL_FROM"];
  const passwords = ["PG_RELAY_PASSWORD", "NATS_RELAY_PASSWORD"];
  assert.deepEqual(problems(bare, "relay"), [...passwords, ...sender, "MAIL_SECRET"]);
  assert.deepEqual(problems({ ...bare, MAIL_DELIVERY: "off" }, "relay"), [
    ...passwords,
    "MAIL_SECRET",
  ]);
  assert.deepEqual(problems(bare, "migrate"), ["PG_OWNER_PASSWORD", "NATS_OWNER_PASSWORD"]);
  for (const service of ["api", "relay", "migrate"] as const) verify(live, service);
});
test("what is wrong is named, whatever it is, and its value never is", () => {
  const wrong: [Name, string, ("api" | "relay" | "migrate")?][] = [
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
  assert.deepEqual(problems({ ...live, OIDC_API_KEY: live.OIDC_CLIENT_KEY }, "api"), [
    "OIDC_API_KEY",
  ]);
});
test("other errors are not printed, because they could repeat a secret", () => {
  assert.equal(reason(Error("password authentication failed for x"), "Failed"), "Failed");
  assert.equal(
    reason(Error("Invalid configuration for A, B"), "Failed"),
    "Invalid configuration for A, B. See docs/setup/environment-variables.md",
  );
});
