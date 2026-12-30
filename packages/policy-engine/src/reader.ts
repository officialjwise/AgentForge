// Whether an answer of the policy service lets a program act. Programs in other languages have readers of
// their own. All of them pass the same cases (fixtures/policy/answers.v1.json).
import answers from "@agentforge/contracts/policy/answer.v1.schema.json" with { type: "json" };
import common from "@agentforge/contracts/policy/common.v1.schema.json" with { type: "json" };
import type { Answer, Permission, Question, Step } from "@agentforge/contracts/policy/v1";
import { canonical, forArguments, Refused } from "./canonical.ts";
import { reader } from "./check.ts";
export interface Reading {
  // Who reads it.
  readonly program_id: string;
  // Seconds since the moment before the question was sent to which this is the answer, by a clock that never
  // goes back. Whoever sends a question twice counts each sending by itself.
  readonly since: number;
  // The time of the database of the service, for whoever can ask it. As the contract writes a time.
  readonly now?: string;
  // Whether this obligation is met, by what the backend has shown and not by what the run asks for.
  readonly meets: (name: string, value: unknown) => boolean;
}
const read = reader<Answer>(answers);
const same: Readonly<Record<keyof Step, true>> = {
  action: true,
  tenant_id: true,
  project_id: true,
  principal_id: true,
  resource: true,
  request_hash: true,
  starts: true,
  run_id: true,
  attempt_id: true,
  previous_attempt_id: true,
};
// The answer as it came. JSON.parse keeps the last of two members with the same name and says nothing, so two
// readers could read two answers. The service sends the canonical text, and every other one is refused.
export function answerIn(text: string): unknown {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new Refused("not_json");
  }
  if (canonical(answer, forArguments) !== text) throw new Refused("not_canonical");
  return answer;
}
const isTime = new RegExp(common.$defs.time.pattern);
// "…:05Z" is before "…:05.5Z", and as texts they stand the other way round.
const full = (time: string) => time.slice(0, 19) + "." + time.slice(20, -1).padEnd(9, "0");
export function permissionIn(answer: unknown, question: Question, own: Reading): Permission {
  const no = (code: string, at = ""): never => {
    throw new Refused(code, at);
  };
  const { value } = read(answer, forArguments);
  if (value.outcome !== "permission")
    return no(value.outcome === "refused" ? value.code : value.outcome);
  const { permission } = value;
  if (question.ask !== "now") no("only_asked_whether");
  if ([value.question_id, permission.question_id].some((id) => id !== question.question_id))
    no("another_question");
  if (permission.program_id !== own.program_id) no("another_program");
  const text = (x: unknown) => (x === undefined ? "" : canonical(x, forArguments));
  for (const name of Object.keys(same) as (keyof Step)[])
    if (text(permission[name]) !== text(question[name])) no("another_step", "/" + name);
  for (const [name, value] of Object.entries(permission.obligations))
    if (!own.meets(name, value)) no("obligation_not_met", "/" + name);
  // Of the two ends the first one counts. A clock that says nothing sensible is no reason to act.
  const { seconds_left, expires_at } = permission;
  const before = (now: string) => isTime.test(now) && full(now) < full(expires_at);
  if (!(own.since >= 0 && own.since < seconds_left) || (own.now !== undefined && !before(own.now)))
    no("permission_ended");
  return permission;
}
