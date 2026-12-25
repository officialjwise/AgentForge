// The engine is a pure function. So it has nothing in it with which it could look at a clock, at chance or
// at the world outside.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
const from = new URL("../src/", import.meta.url);
const files = readdirSync(from).map(
  (file) => [file, readFileSync(new URL(file, from), "utf8")] as const,
);

test("uses nothing but hashes, the check of schemas and the contracts", () => {
  const known = [
    /^\.\/[a-z]+\.ts$/,
    /^@agentforge\/contracts\/policy\//,
    /^ajv\/dist\/2020\.js$/,
    /^node:crypto$/,
  ];
  assert.ok(files.length > 5);
  for (const [file, text] of files) {
    const places = [...text.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map(
      ([, place]) => place!,
    );
    for (const place of places)
      assert.ok(
        known.some((k) => k.test(place)),
        file + " uses " + place,
      );
    // Also none in another spelling.
    assert.equal(
      text.match(/\bimport\b/g)?.length ?? 0,
      text.match(/^import /gm)?.length ?? 0,
      file,
    );
  }
});
test("asks nobody for the time, for chance or for anything outside", () => {
  const others =
    /\b(?:Date|performance|Temporal|Intl|random\w*|process|globalThis|fetch|require|eval|Function|set(?:Timeout|Interval|Immediate)|queueMicrotask|async|await|Promise|Atomics|SharedArrayBuffer|console)\b/;
  for (const [file, text] of files) {
    const code = text.replace(/^\s*\/\/.*$/gm, "").replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
    assert.equal(others.exec(code)?.[0], undefined, file);
  }
});
