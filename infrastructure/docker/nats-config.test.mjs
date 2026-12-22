// NATS parses the text of a variable as configuration. A credential such as 12e4... then lexes as a
// number, the rest is a syntax error and the server exits. compose.dev.yaml therefore passes every
// credential in quotes. These checks use fixed synthetic values and a Compose project of their own.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const required = [...read("compose.dev.yaml").matchAll(/\$\{(\w+):\?/g)].map(([, name]) => name);
const credentials = [...read("nats.conf").matchAll(/password: \$(\w+)/g)].map(([, name]) => name);
const compose = (value, ...args) =>
  spawnSync(
    "docker",
    [
      "compose",
      "-p",
      "agentforge-nats-config-test",
      "-f",
      "infrastructure/docker/compose.dev.yaml",
      ...args,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, ...Object.fromEntries(required.map((name) => [name, value])) },
    },
  );
const check = (value, ...options) =>
  compose(
    value,
    ...["run", "--rm", "--no-deps", "-T", ...options],
    ...["nats", "-c", "/etc/nats/agentforge.conf", "-t"],
  );
// Each is a credential that config.ts accepts: 32 to 128 characters of A-Z, a-z, 0-9, _ and -.
const shapes = {
  "a number with a size suffix": "12e4".padEnd(64, "a"),
  "digits only": "7".repeat(64),
  "a date": "2026-12-22".padEnd(64, "-"),
  "a negative number": "-1".padEnd(64, "0"),
  "ordinary text": "s".padEnd(64, "a"),
};

test("Compose quotes every credential that nats.conf reads", () => {
  assert.equal(credentials.length, 3);
  const value = shapes["a number with a size suffix"];
  const result = compose(value, "config", "--format", "json");
  assert.equal(result.status, 0, result.stderr);
  const { environment } = JSON.parse(result.stdout).services.nats;
  for (const name of credentials) assert.equal(environment[name], JSON.stringify(value), name);
});

test("the pinned server accepts every shape of credential", { timeout: 180_000 }, () => {
  for (const [shape, value] of Object.entries(shapes)) {
    const result = check(value);
    assert.equal(result.status, 0, shape + ": " + result.stderr);
  }
});

// The control: without quotes the same value must still fail, or the test above proves nothing.
test("the pinned server refuses the same value without quotes", { timeout: 60_000 }, () => {
  const value = shapes["a number with a size suffix"];
  const result = check(value, "-e", credentials[0] + "=" + value);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, new RegExp(credentials[0]));
});

after(() => {
  const result = compose("x", "down", "--volumes", "--remove-orphans");
  assert.equal(result.status, 0, result.stderr);
});
