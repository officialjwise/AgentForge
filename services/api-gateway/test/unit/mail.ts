import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { catalogue } from "@agentforge/email";
import type { Pool } from "pg";
import { delivery } from "../../src/config/config";
import { tidy } from "../../src/outbox/housekeeping";
import { fixture, sink } from "../fixtures";

test("the gateway queues exactly the messages the catalogue says it owns", () => {
  const used = new Set<string>();
  for (const file of readdirSync("src", { recursive: true, encoding: "utf8" }))
    if (file.endsWith(".ts"))
      for (const [, key] of readFileSync("src/" + file, "utf8").matchAll(
        /\btemplate(?:: | = )"([a-z_]+(?:\.[a-z_]+)+)"/g,
      ))
        used.add(key!);
  const owned = catalogue.filter((e) => e.owner === "api-gateway" && e.status === "active");
  assert.deepEqual([...used].sort(), owned.map((e) => e.key).sort());
});
test("the settings for delivery", () => {
  const settings = (changes: Record<string, string>) =>
    delivery({ ...fixture, AF_STAGE: "development", TEST_AUTH: "", ...changes });
  const secret = "correct-horse/battery+staple=";
  const invalid = (changes: Record<string, string>, name: string) =>
    assert.throws(
      () => settings(changes),
      (e: Error) => {
        // The name and nothing else: a start-up error ends up in logs.
        assert.equal(e.message, "Invalid configuration for " + name, JSON.stringify(changes));
        return true;
      },
    );
  assert.deepEqual(settings({ MAIL_REPLY_TO: "help@agentforge.test" }), {
    server: { host: "localhost", port: 51025, security: "none" },
    sender: {
      from: { address: "no-reply@agentforge.test", name: "AgentForge (local development)" },
      reply_to: { address: "help@agentforge.test" },
      setting: { environment: "Local development" },
    },
  });
  assert.equal(settings({ MAIL_DELIVERY: "off" }), undefined);
  // Nothing leaves a workstation, whatever a file says.
  for (const host of ["smtp.example.com", "localhost.example.com", "10.0.0.5", "::2"])
    invalid({ SMTP_HOST: host }, "SMTP_HOST");
  for (const host of ["127.0.0.1", "::1"])
    assert.equal(settings({ SMTP_HOST: host })!.server.host, host);
  const live = {
    NODE_ENV: "production",
    AF_STAGE: "production",
    SMTP_HOST: "smtp.example.com",
    SMTP_PORT: "587",
    SMTP_SECURITY: "starttls",
    SMTP_USER: "AKIAEXAMPLE",
    SMTP_PASSWORD: secret,
    MAIL_FROM: "no-reply@example.com",
  };
  const { server, sender } = settings(live)!;
  assert.deepEqual(server, {
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
    user: "AKIAEXAMPLE",
    password: secret,
  });
  // Customers see no label. Staging says what it is.
  assert.deepEqual(sender, {
    from: { address: "no-reply@example.com", name: "AgentForge" },
    setting: {},
  });
  const staging = settings({ ...live, AF_STAGE: "staging" })!.sender;
  assert.deepEqual(
    [staging.from.name, staging.setting],
    ["AgentForge (staging)", { environment: "Staging" }],
  );
  // What suits a workstation is never assumed on a server.
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURITY", "MAIL_FROM"])
    invalid({ ...live, [name]: "" }, name);
  invalid({ ...live, SMTP_SECURITY: "none" }, "SMTP_SECURITY");
  invalid({ ...live, SMTP_USER: "" }, "SMTP_USER");
  invalid({ ...live, SMTP_PASSWORD: "" }, "SMTP_PASSWORD");
  invalid({ SMTP_USER: "a", SMTP_PASSWORD: secret }, "SMTP_SECURITY");
  for (const [name, value] of [
    ["SMTP_HOST", "smtp.example.com:25"],
    ["SMTP_HOST", "smtp example"],
    ["SMTP_PASSWORD", "two words"],
    ["SMTP_PASSWORD", "line\r\nbreak"],
    ["MAIL_FROM", "AgentForge <no-reply@example.com>"],
    ["MAIL_FROM", "a@b\r\nBcc: c@d"],
    ["MAIL_REPLY_TO", "nobody"],
  ] as const)
    invalid({ ...live, [name]: value }, name);
});
test("housekeeping goes on in steps, past a table that fails, until it is told to stop", async () => {
  const lines: string[] = [];
  const log = sink((line) => lines.push(line));
  const answers: Record<string, (number | Error)[]> = {
    idempotency_keys: [1000, 1000, 3],
    mail_messages: [Object.assign(Error("deadlock on somebody@example.test"), { code: "40P01" })],
    outbox_events: [0],
    web_sessions: [5],
    auth_sessions: [0],
  };
  const db = {
    query: (statement: string) => {
      const next = answers[/DELETE FROM control\.(\w+)/.exec(statement)![1]!]!.shift();
      if (next instanceof Error) throw next;
      return Promise.resolve({ rowCount: next });
    },
  } as unknown as Pool;
  assert.deepEqual(await tidy(db, log), {
    idempotency_keys: 2003,
    outbox_events: 0,
    web_sessions: 5,
    auth_sessions: 0,
  });
  assert.deepEqual(
    lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .map((l) => [l.event, l.table, l.code]),
    [
      ["housekeeping.failed", "mail_messages", "40P01"],
      ["housekeeping.done", undefined, undefined],
    ],
  );
  assert.ok(!lines.join("").includes("somebody@"));
  assert.deepEqual(await tidy(db, log, () => true), {});
});
