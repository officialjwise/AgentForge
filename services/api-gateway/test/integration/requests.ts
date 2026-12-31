// Requests to agree to a step, made as people and programs make them: somebody asks in the customer API, the
// program asks whether it may be, and others say something about it.
import assert from "node:assert/strict";
import type { Question } from "@agentforge/contracts/policy/v1";
import { internal } from "../../src/common/ids";
import type { Answer, Person } from "./setup";
import { thing, type Change, type Scene, type Steps } from "./steps";
// Why the API says no: the reason if it gives one, and its code otherwise.
export const why = (r: Answer) => (r.json?.reason as string | undefined) ?? r.code;
export const early: Change = { ask: "may_this_be" };
export interface Request {
  readonly q: Question;
  readonly id: string;
  readonly uuid: string;
  readonly url: string;
  readonly hash: string;
  readonly expires_at: string;
}
export type Choice = "agree" | "refuse" | "withdraw";
export const again = (q: Question, change: object = {}) =>
  ({ ...q, question_id: thing("qst"), ...change }) as Question;
export const now = (q: Question) => {
  const { content: _, ...rest } = q;
  return again(rest as Question, { ask: "now" });
};
export function requests(s: Steps) {
  const run = async (sql: string, values: unknown[] = []) =>
    (await s.root.query<Record<string, any>>(sql, values)).rows;
  // Somebody asks for the step, and the program gets the record.
  async function ask(place: Scene, change: Change = {}, environment = "staging", who?: Person) {
    const q = place.question({ ...early, ...change, ...(who ? { principal_id: who.wire } : {}) });
    const asked = await place.wants(q, environment, who);
    assert.equal(asked.status, 200, JSON.stringify(asked.json));
    return { ...q, asked_id: asked.json.id as string } as Question;
  }
  async function request(
    place: Scene,
    change?: Change,
    environment?: string,
    who = place.person,
    // As if they had asked a while ago, so that this many seconds are left.
    left = 300,
  ): Promise<Request> {
    const q = await ask(place, change, environment, who);
    if (left < 300) await s.older(q, 300 - left);
    const answer = await s.send(q);
    assert.ok(answer.outcome === "needs_approval" && answer.approval, JSON.stringify(answer));
    assert.equal(answer.approval.state, "open");
    const { approval_id: id, expires_at } = answer.approval,
      url = place.org.url + "/approvals/" + id;
    const seen = await place.as(who)("GET", url);
    assert.equal(seen.status, 200, JSON.stringify(seen.json));
    return { q, id, uuid: internal("apr", id)!, url, hash: seen.json.request_hash, expires_at };
  }
  const vote = (
    place: Scene,
    who: Person,
    r: Request,
    choice: Choice,
    changes?: Parameters<Scene["as"]>[1],
  ) =>
    place.as(who, changes)(
      "POST",
      r.url + "/" + choice,
      choice === "withdraw"
        ? {}
        : {
            body: {
              request_hash: r.hash,
              ...(choice === "refuse" ? { reason: "Not on a Friday." } : {}),
            },
          },
    );
  const contents = async ({ uuid }: Request) =>
    (await run("SELECT 1 FROM policy.shown WHERE approval_id=$1", [uuid])).length;
  const state = async (place: Scene, r: Request) =>
    (await place.as(place.person)("GET", r.url)).json.status as string;
  const votes = async (place: Scene) =>
    (await run("SELECT id FROM policy.votes WHERE tenant_id=$1", [place.org.tenant])).length;
  return { run, ask, request, vote, contents, state, votes };
}
