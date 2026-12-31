// Reads a question as it came. Two readers of the same text could read two questions if a member stood there
// twice, so only the one spelling of RFC 8785 is taken.
import Ajv from "ajv/dist/2020";
import common from "@agentforge/contracts/policy/common.v1.schema.json";
import ending from "@agentforge/contracts/policy/ending.v1.schema.json";
import look from "@agentforge/contracts/policy/look.v1.schema.json";
import schema from "@agentforge/contracts/policy/question.v1.schema.json";
import refusals from "@agentforge/contracts/policy/refusals.v1.json";
import type { Answer, Ending, Look, Question } from "@agentforge/contracts/policy/v1";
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
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
// Bytes that are no UTF-8 have no text: another reader could make another one out of them. A mark for the order
// of the bytes stays in the text, so it is not the spelling that is taken.
export function textOf(body: Buffer) {
  try {
    return utf8.decode(body);
  } catch {
    return undefined;
  }
}
// A question that cannot be read gets a refusal if it says which one it is, and is no question otherwise.
export function questionIn(text: string | undefined, value: unknown): Asking | Answer {
  if (text !== undefined && isCanonical(text, value) && valid(value))
    return { question: value, hash: sha256(text) };
  const { question_id } = Object(value) as { readonly question_id?: unknown };
  if (typeof question_id !== "string" || !isQuestionId.test(question_id)) throw invalidField("");
  return refused(question_id, "question_invalid");
}
// The two other messages of a program. What cannot be read gets no answer, because nothing says what it is about.
const messageIn =
  <T>(fits: (value: unknown) => value is T) =>
  (text: string | undefined, value: unknown): T => {
    if (text === undefined || !isCanonical(text, value) || !fits(value)) throw invalidField("");
    return value;
  };
export const endingIn = messageIn(ajv.compile<Ending>(ending));
export const lookIn = messageIn(ajv.compile<Look>(look));
function isCanonical(text: string, value: unknown) {
  try {
    return canonical(value, room) === text;
  } catch (e) {
    if (e instanceof Refused) return false;
    throw e;
  }
}
// Members in the order of RFC 8785, so that what is sent is the text that every reader expects.
export const ordered = <T extends object>(answer: T) => JSON.parse(canonical(answer, room)) as T;
