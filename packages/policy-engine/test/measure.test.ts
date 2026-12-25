import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate } from "../src/index.ts";
import { calls, full, hostile, measure } from "./measure.ts";
import { made, rules } from "./samples.ts";
// 5A-N01 is about 95 of 100 decisions, and "pnpm measure" shows those. Here other tests run at the same time
// and take turns with this one, so only the middle says something about the engine.
test("decides by the default rules in less than 5 ms", () => {
  for (const [title, facts] of Object.entries(calls)) {
    const call = made(facts);
    const { p50 } = measure(500, () => evaluate(call, rules));
    assert.ok(p50 < 5, `${title}: ${p50.toFixed(2)} ms`);
  }
});
test("nobody can make it stand still, with whatever rules and files", () => {
  for (const facts of Object.values(calls)) evaluate(made(facts), rules, full);
  for (const [title, [facts, bundle]] of Object.entries(hostile)) {
    const call = made(facts);
    const { p50 } = measure(3, () => evaluate(call, rules, bundle));
    assert.ok(p50 < 2000, `${title}: ${p50.toFixed(0)} ms`);
  }
});
