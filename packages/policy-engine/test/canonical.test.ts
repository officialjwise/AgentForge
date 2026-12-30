import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import * as fc from "fast-check";
import { frozen } from "../src/canonical.ts";
import { canonical, Refused, type Limits } from "../src/index.ts";
import { runs } from "./samples.ts";
const wide: Limits = { depth: 100, bytes: 10_000_000, values: 1_000_000 };
const refusal = (value: unknown, limits = wide) => {
  try {
    canonical(value, limits);
  } catch (e) {
    if (e instanceof Refused) return e.message;
    throw e;
  }
  return "nothing";
};

test("writes numbers as Appendix B of RFC 8785 does", () => {
  const samples = {
    "0000000000000000": "0",
    "8000000000000000": "0",
    "0000000000000001": "5e-324",
    "8000000000000001": "-5e-324",
    "7fefffffffffffff": "1.7976931348623157e+308",
    ffefffffffffffff: "-1.7976931348623157e+308",
    "4340000000000000": "9007199254740992",
    c340000000000000: "-9007199254740992",
    "4430000000000000": "295147905179352830000",
    "44b52d02c7e14af5": "9.999999999999997e+22",
    "44b52d02c7e14af6": "1e+23",
    "44b52d02c7e14af7": "1.0000000000000001e+23",
    "444b1ae4d6e2ef4e": "999999999999999700000",
    "444b1ae4d6e2ef4f": "999999999999999900000",
    "444b1ae4d6e2ef50": "1e+21",
    "3eb0c6f7a0b5ed8c": "9.999999999999997e-7",
    "3eb0c6f7a0b5ed8d": "0.000001",
    "41b3de4355555553": "333333333.3333332",
    "41b3de4355555554": "333333333.33333325",
    "41b3de4355555555": "333333333.3333333",
    "41b3de4355555556": "333333333.3333334",
    "41b3de4355555557": "333333333.33333343",
    becbf647612f3696: "-0.0000033333333333333333",
    "43143ff3c1cb0959": "1424953923781206.2",
  };
  const number = (hex: string) => Buffer.from(hex, "hex").readDoubleBE();
  for (const [hex, text] of Object.entries(samples))
    assert.equal(canonical(number(hex), wide), text, hex);
  for (const hex of ["7fffffffffffffff", "7ff0000000000000", "fff0000000000000"])
    assert.equal(refusal(number(hex)), "not_finite");
});
test("writes the example of RFC 8785 byte by byte", () => {
  // Sections 3.2.2 and 3.2.4.
  const given = String.raw`{
    "numbers": [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001],
    "string": "\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/",
    "literals": [null, true, false]
  }`;
  const bytes = `
    7b 22 6c 69 74 65 72 61 6c 73 22 3a 5b 6e 75 6c 6c 2c 74 72 75 65 2c 66 61 6c 73 65 5d 2c 22 6e
    75 6d 62 65 72 73 22 3a 5b 33 33 33 33 33 33 33 33 33 2e 33 33 33 33 33 33 33 2c 31 65 2b 33 30
    2c 34 2e 35 2c 30 2e 30 30 32 2c 31 65 2d 32 37 5d 2c 22 73 74 72 69 6e 67 22 3a 22 e2 82 ac 24
    5c 75 30 30 30 66 5c 6e 41 27 42 5c 22 5c 5c 5c 5c 5c 22 2f 22 7d`;
  assert.equal(
    Buffer.from(canonical(JSON.parse(given), wide)).toString("hex"),
    bytes.replace(/\s/g, ""),
  );
});
test("writes the vectors of the evidence contract, which has the same form", () => {
  const folder = import.meta.resolve("@agentforge/contracts/policy/v1");
  const vectors = new URL("../fixtures/evidence/canonical/", folder);
  const inputs = readdirSync(vectors).filter((name) => name.endsWith(".input.json"));
  assert.ok(inputs.length >= 9);
  for (const name of inputs) {
    const read = (end: string) =>
      readFileSync(new URL(name.replace(".input.json", end), vectors), "utf8");
    assert.equal(canonical(JSON.parse(read(".input.json")), wide), read(".canonical"), name);
  }
});

// Appendix A of the RFC, in the shortest form that says the same.
const simple = (v: unknown): string =>
  Array.isArray(v)
    ? "[" + v.map(simple).join() + "]"
    : typeof v === "object" && v !== null
      ? "{" +
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([name, member]) => JSON.stringify(name) + ":" + simple(member))
          .join() +
        "}"
      : JSON.stringify(v);
const anything = fc.jsonValue({ stringUnit: "binary", maxDepth: 6 });
// The same content, with the members of every object in another order.
const turned = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(turned)
    : typeof v === "object" && v !== null
      ? Object.fromEntries(
          Object.entries(v)
            .reverse()
            .map(([name, member]) => [name, turned(member)]),
        )
      : v;
test("agrees with a second implementation, whatever the order of the members", async () => {
  await fc.assert(
    fc.property(anything, (v) => {
      const text = canonical(v, wide);
      assert.equal(text, simple(v));
      assert.equal(canonical(turned(v), wide), text);
      assert.equal(canonical(JSON.parse(text), wide), text);
    }),
    runs(5000),
  );
});
test("refuses what JSON has no place for, and says where", () => {
  class Money {
    amount = 1;
  }
  const loop: unknown[] = [];
  loop.push(loop);
  const more = Object.assign([1], { extra: true });
  const gap = [1, 2, 3];
  delete gap[1];
  const hidden = Object.defineProperty({}, "secret", { value: 1 });
  const cases: [unknown, string][] = [
    [undefined, "not_json"],
    [{ a: undefined }, "not_json at /a"],
    [{ a: [1, () => 1] }, "not_json at /a/1"],
    [{ a: Symbol("s") }, "not_json at /a"],
    [{ a: 1n }, "not_json at /a"],
    [{ a: NaN }, "not_finite at /a"],
    [[[-Infinity]], "not_finite at /0/0"],
    [new Date(0), "not_json"],
    [{ m: new Map() }, "not_json at /m"],
    [{ m: new Money() }, "not_json at /m"],
    [Object.create({ inherited: 1 }), "not_json"],
    [more, "not_json"],
    [gap, "not_json"],
    [hidden, "not_json at /secret"],
    [{ [Symbol("s")]: 1 }, "not_json"],
    [loop, "too_deep at " + "/0".repeat(100)],
    [{ a: "\ud800" }, "broken_text at /a"],
    [{ a: "\udc00\ud800" }, "broken_text at /a"],
    // The name itself cannot be shown either.
    [{ "\ud800": 1 }, "broken_text"],
    [{ "a/b~c": 1n }, "not_json at /a~1b~0c"],
    [{ ["x".repeat(300)]: 1n }, "not_json at /" + "x".repeat(100)],
  ];
  for (const [value, message] of cases) assert.equal(refusal(value), message);
  assert.equal(canonical({ a: "\ud83d\ude00" }, wide), '{"a":"😀"}');
  // An object without a prototype holds plain data too.
  assert.equal(canonical(Object.assign(Object.create(null), { b: 1 }), wide), '{"b":1}');
});
test("reads each member once, and nothing that is computed", () => {
  let asked = 0;
  const computed = {
    get a() {
      return ++asked;
    },
  };
  assert.equal(refusal(computed), "not_json at /a");
  assert.equal(asked, 0);
  // Says something else each time it is asked.
  const shifty = new Proxy(
    { a: 0 },
    {
      getOwnPropertyDescriptor: () => ({
        value: ++asked,
        enumerable: true,
        configurable: true,
        writable: true,
      }),
      get: () => ++asked,
    },
  );
  assert.equal(canonical(shifty, wide), '{"a":1}');
  assert.equal(asked, 1);
});
test("keeps names that mean something to JavaScript as plain names", () => {
  const given = '{"__proto__":{"polluted":true},"constructor":1,"toString":2}';
  const v = frozen<Record<string, unknown>>(given);
  assert.equal(canonical(v, wide), given);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.ok(Object.isFrozen(v) && Object.isFrozen(Object.entries(v)[0]![1]));
});
test("stops at its limits, and not before", () => {
  const nested = (depth: number) => JSON.parse("[".repeat(depth) + "]".repeat(depth)) as unknown;
  assert.equal(refusal(nested(5), { depth: 5, bytes: 100, values: 9 }), "nothing");
  assert.equal(refusal(nested(6), { depth: 5, bytes: 100, values: 9 }), "too_deep at /0/0/0/0/0");
  // Two bytes of the ten are the quotes, and the euro sign has three.
  assert.equal(refusal("€€aa", { depth: 1, bytes: 10, values: 9 }), "nothing");
  assert.equal(refusal("€€aaa", { depth: 1, bytes: 10, values: 9 }), "too_large");
  const few = { depth: 9, bytes: 100, values: 4 };
  assert.equal(refusal({ a: [1, 2] }, few), "nothing");
  assert.equal(refusal({ a: [1, 2, 3] }, few), "too_large at /a/2");
  // A long list ends before anybody writes down its names.
  assert.equal(refusal([1, 2, 3, 4, 5], few), "too_large");
  assert.equal(
    refusal({ a: ["x".repeat(20)] }, { depth: 9, bytes: 10, values: 9 }),
    "too_large at /a/0",
  );
});
