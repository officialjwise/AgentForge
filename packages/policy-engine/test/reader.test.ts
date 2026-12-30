// Every reader of an answer passes the same cases. Those of programs in other languages read the same file.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Question } from "@agentforge/contracts/policy/v1";
import given from "../../contracts/fixtures/policy/answers.v1.json" with { type: "json" };
import { permissionIn, Refused } from "../src/index.ts";
type Case = (typeof given.cases)[number];
const reading = (c: Case) => ({
  program_id: given.program_id,
  since: c.seconds_since_question,
  ...(c.database_time === null ? {} : { now: c.database_time }),
  meets: (name: string, value: unknown) =>
    c.can_meet.includes(typeof value === "string" ? name + ":" + value : name),
});
const outcome = (c: Case) => {
  try {
    return permissionIn(c.answer, c.question as Question, reading(c));
  } catch (e) {
    if (e instanceof Refused) return e.code + (e.at && " at " + e.at);
    throw e;
  }
};
for (const c of given.cases)
  test(`${c.acts ? "acts" : "does not act"}: ${c.name}`, () => {
    const found = outcome(c);
    if (c.acts) assert.deepEqual(found, (c.answer as { permission?: object }).permission);
    else assert.equal(typeof found, "string");
  });
test("says why it does not act", () => {
  const why = (name: string) => outcome(given.cases.find((c) => c.name === name)!);
  const cases: [string, string][] = [
    ["it may be, which is no permission", "allowed"],
    ["somebody has agreed, which is no permission", "needs_approval"],
    ["denied", "denied"],
    ["refused", "asked_ended"],
    ["a permission as an answer to the question whether it may be", "only_asked_whether"],
    ["an answer to another question", "another_question"],
    ["a permission for another question", "another_question"],
    ["for another program", "another_program"],
    ["another run", "another_step at /run_id"],
    ["another way to start", "another_step at /starts"],
    ["another attempt before", "another_step at /previous_attempt_id"],
    [
      "the network has to be closed, and nobody has shown that it is",
      "obligation_not_met at /egress_policy",
    ],
    ["the output has to be limited, and nobody does it", "obligation_not_met at /max_output_bytes"],
    ["it is over by the clock of the database", "permission_ended"],
    ["the way of the question took too long", "permission_ended"],
    ["a clock that went back", "permission_ended"],
  ];
  for (const [name, code] of cases) assert.equal(why(name), code, name);
});
test("an answer that is no plain data is none", () => {
  const { question, answer } = given.cases[0]!;
  for (const other of [null, undefined, [], "permission", { ...answer, permission: undefined }])
    assert.throws(
      () => permissionIn(other, question as Question, reading(given.cases[0]!)),
      Refused,
    );
});
