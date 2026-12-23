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
test("a published answer cannot become provisional", () => {
  assert.throws(
    () => check(contract({ a: text }), contract({ a: text }, provisional)),
    /No longer promised/,
  );
});
