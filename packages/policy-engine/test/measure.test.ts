import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate } from "../src/index.ts";
import { prepare } from "../src/index.ts";
import { call as readable, chance, load, make } from "./hostile.ts";
import { calls, full, hostile, largest, measure, worked } from "./measure.ts";
import { codes, decide, made, rules } from "./samples.ts";
// 5A-N01 is about 95 of 100 decisions by the clock, and "pnpm measure" shows those. Here other tests run at the
// same time and take turns with this one. So this counts the time that the decision itself needs, and the
// middle of it. By the clock, decisions on a busy hosted computer took up to twice as long as on a quieter one.
// An engine that waits for something would not be found here, only by the clock of "pnpm measure".
test("decides by the default rules in less than 5 ms", (t) => {
  for (const [title, facts] of Object.entries(calls)) {
    const call = made(facts),
      start = performance.now();
    const { p50, p95 } = measure(500, () => evaluate(call, rules), worked);
    const clock = (performance.now() - start) / 500;
    const said = `${title}: ${p50.toFixed(2)} ms, 95 of 100 below ${p95.toFixed(2)}, by the clock ${clock.toFixed(2)}`;
    t.diagnostic(said);
    assert.ok(p50 < 5, said);
  }
});
test("nobody can make it stand still, with whatever rules and files", () => {
  for (const facts of [...Object.values(calls), largest]) evaluate(made(facts), rules, full);
  for (const [title, [facts, bundle]] of Object.entries(hostile)) {
    const call = made(facts);
    const { p50 } = measure(3, () => evaluate(call, rules, bundle), worked);
    assert.ok(p50 < 100, `${title}: ${p50.toFixed(0)} ms`);
  }
});
test("neither can what chance makes up", (t) => {
  // The same 300 every time. "node test/hostile.ts 600" looks for new ones.
  const c = chance(20261230);
  const slowest = {
    "reading a call": 0,
    "deciding with the platform's rules": 0,
    "deciding with both": 0,
  };
  let judged = 0;
  for (let i = 0; i < 300; i++) {
    const { facts, ours } = make(c);
    const note = (what: keyof typeof slowest, work: () => unknown) => {
      const { p50 } = measure(3, work, worked);
      slowest[what] = Math.max(slowest[what], p50);
    };
    note("reading a call", () => prepare(facts));
    const call = readable(facts),
      theirs = load(ours);
    if ("refused" in call || !theirs) continue;
    judged++;
    note("deciding with the platform's rules", () => evaluate(call, rules));
    note("deciding with both", () => evaluate(call, rules, theirs));
    // Whatever somebody names their files, the platform's own rules are read to their end.
    assert.ok(!codes(evaluate(call, rules)).includes("too_much_work"));
  }
  t.diagnostic(
    Object.entries(slowest)
      .map(([what, ms]) => `${what}: at most ${ms.toFixed(1)} ms`)
      .join(", "),
  );
  assert.ok(judged > 150, String(judged));
  for (const [what, ms] of Object.entries(slowest))
    assert.ok(ms < 100, `${what}: ${ms.toFixed(0)} ms`);
});
test("the largest call is still decided by the platform's rules and by a full bundle", () => {
  assert.deepEqual(codes(decide(largest)), ["write_workspace"]);
  assert.deepEqual(codes(decide(largest, full)), ["write_workspace"]);
  // One more character is too much.
  const { files } = largest.arguments as { files: string[] };
  const length = files.join("").length;
  assert.ok(length > 64 * 1024 - 600 && length <= 64 * 1024, String(length));
});
