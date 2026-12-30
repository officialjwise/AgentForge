// Reads a question as it came. Two readers of the same text could read two questions if a member stood there
// twice, so only the one spelling of RFC 8785 is taken.
import Ajv from "ajv/dist/2020";
import common from "@agentforge/contracts/policy/common.v1.schema.json";
import schema from "@agentforge/contracts/policy/question.v1.schema.json";
import refusals from "@agentforge/contracts/policy/refusals.v1.json";
import type { Answer, Question } from "@agentforge/contracts/policy/v1";
import { canonical, Refused, sha256 } from "@agentforge/policy-engine";
import { invalidField } from "../common/errors/problem";
export type Refusal = keyof typeof refusals.refusals;
// A content of 256 KiB and what stands around it. A larger one still gets an answer that says so.
export const room = { depth: 34, bytes: 512 * 1024, values: 40_000 };
const ajv = new Ajv({ strictTypes: false, logger: false });
ajv.addSchema(common);
const valid = ajv.compile<Question>(schema);
const isQuestionId = new RegExp(common.$defs.question_id.pattern);
export interface Asking {
  readonly question: Question;
  // Of the whole text. The same ID with another one is another question.
  readonly hash: string;
}
export const refused = (question_id: string, code: Refusal): Answer => ({
  schema_version: "1.0",
  question_id,
  outcome: "refused",
  code,
});
// A question that cannot be read gets a refusal if it says which one it is, and is no question otherwise.
export function questionIn(text: string, value: unknown): Asking | Answer {
  if (isCanonical(text, value) && valid(value)) return { question: value, hash: sha256(text) };
  const { question_id } = Object(value) as { readonly question_id?: unknown };
  if (typeof question_id !== "string" || !isQuestionId.test(question_id)) throw invalidField("");
  return refused(question_id, "question_invalid");
}
function isCanonical(text: string, value: unknown) {
  try {
    return canonical(value, room) === text;
  } catch (e) {
    if (e instanceof Refused) return false;
    throw e;
  }
}
// Members in the order of RFC 8785, so that what is sent is the text that every reader expects.
export const ordered = (answer: Answer) => JSON.parse(canonical(answer, room)) as Answer;
