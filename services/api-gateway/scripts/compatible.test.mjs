import test from "node:test";
import assert from "node:assert/strict";
import { comparePaths as check } from "./compatible.mjs";
const text = { type: "string", maxLength: 40 };
const answer = (properties) => ({
  description: "The result.",
  content: { "application/json": { schema: { type: "object", properties } } },
});
const contract = (properties, more = {}) => ({
  "/things": {
    get: {
      operationId: "listThings",
      parameters: [{ name: "q", in: "query", schema: text }],
      responses: { 200: answer(properties), 503: answer({ code: text }) },
      ...more,
    },
  },
});
const provisional = { "x-agentforge-provisional": true };
test("a published answer keeps its members and may gain others", () => {
  check(contract({ a: text }), contract({ a: text, b: text }));
  assert.throws(() => check(contract({ a: text, b: text }), contract({ a: text })), /Breaking/);
  assert.throws(() => check(contract({ a: text }), contract({ a: { type: "integer" } })), /Break/);
  assert.throws(() => check(contract({ a: text }), {}), /Breaking/);
});
test("a list of values may grow, also where null is allowed", () => {
  const one = (...values) => ({ type: "string", enum: values }),
    orNull = (...schemas) => ({ anyOf: [...schemas, { type: "null" }] });
  check(contract({ a: one("x") }), contract({ a: one("x", "y") }));
  check(contract({ a: orNull(one("x")) }), contract({ a: orNull(one("x", "y")) }));
  for (const [before, after] of [
    [one("x", "y"), one("x")],
    [orNull(one("x", "y")), orNull(one("x"))],
    [orNull(one("x")), one("x")],
    [orNull(one("x")), orNull({ type: "integer" })],
    [orNull(one("x")), orNull(one("x"), { type: "integer" })],
  ])
    assert.throws(() => check(contract({ a: before }), contract({ a: after })), /Breaking|New con/);
});
test("only the answer of a provisional operation may still change", () => {
  const before = contract({ a: text }, provisional);
  check(before, contract({ b: text }, provisional));
  // It may also stop being provisional.
  check(before, contract({ b: text }));
  for (const change of [
    { parameters: [] },
    { parameters: [{ name: "q", in: "query", schema: { ...text, maxLength: 20 } }] },
    { responses: { 200: answer({}) } },
    { responses: { 201: answer({ a: text }), 503: answer({ code: text }) } },
    { responses: { 200: answer({}), 503: answer({}) } },
  ])
    assert.throws(() => check(before, contract({ a: text }, { ...provisional, ...change })));
});
test("a parameter may be added or take more, and never takes less", () => {
  const with_ = (...parameters) => contract({ a: text }, { parameters });
  const q = { name: "q", in: "query", schema: text },
    limit = { name: "limit", in: "query", schema: { type: "integer" } },
    who = (pattern) => ({ name: "who", in: "query", schema: { type: "string", pattern } });
  check(with_(q), with_(limit, q));
  check(with_(who("^(usr|svc)_[0-7]$")), with_(who("^(usr|svc|stf)_[0-7]$")));
  check(with_(who("^usr_[0-7]$")), with_(who("^(svc|usr)_[0-7]$")));
  for (const [before, after] of [
    [with_(q, limit), with_(q)],
    [with_(q), with_(q, { ...limit, required: true })],
    [with_(q), with_({ ...q, in: "header" })],
    [with_(q), with_({ ...q, required: true })],
    [with_(q), with_({ ...q, schema: { ...text, pattern: "^a" } })],
    [with_(who("^(usr|svc)_[0-7]$")), with_(who("^(usr|stf)_[0-7]$"))],
    [with_(who("^(usr|svc)_[0-7]$")), with_(who("^(usr|svc|stf)_[0-3]$"))],
    [with_(who("^a+$")), with_(who("^b+$"))],
  ])
    assert.throws(() => check(before, after), /Breaking|New constraint/);
});
test("a published answer cannot become provisional", () => {
  assert.throws(
    () => check(contract({ a: text }), contract({ a: text }, provisional)),
    /No longer promised/,
  );
});
