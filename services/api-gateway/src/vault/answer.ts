// Whether an answer of the evidence store may be used at all (evidence-access-v1.md, section 6). One rule
// that does not hold, and everything that arrived is thrown away.
import { described, exitOf, isEnvelope, isResponse, type Response } from "./contract";
import { read, type Json } from "./document";
import type { Question } from "./request";
export type Answer =
  | { readonly kind: "served"; readonly custody_id: string | null; readonly result: Json }
  | {
      readonly kind: "refused";
      readonly code: string;
      // Whether the contract of today names the code.
      readonly known: boolean;
      readonly custody_id: string | null;
      readonly registered: string | null;
    }
  // Nobody can say how far the store came. The reason is for the log.
  | { readonly kind: "unusable"; readonly why: string };
type Asked = Pick<
  Question,
  "operation" | "access_id" | "attempt" | "query" | "scope_version" | "scope_digest"
>;
const unusable = (why: string): Answer => ({ kind: "unusable", why });
export function judge(exit: number, output: Uint8Array, asked: Asked): Answer {
  // One document, a line feed, and nothing else.
  if (output[0] !== 0x7b || output.at(-2) !== 0x7d || output.at(-1) !== 0x0a)
    return unusable("not_one_document");
  let document: Json;
  try {
    document = read(output);
  } catch (e) {
    return unusable((e as Error).message);
  }
  if (!isResponse(document)) return unusable("not_a_response");
  const { status, error, custody_id, result } = document;
  if (status === "refused") {
    const { code, registered_scope_version: registered } = error!;
    const known = exitOf(code);
    if (known === undefined ? exit < 3 || exit > 5 : exit !== known) return unusable("exit_code");
    // The store does not repeat the claims of a request that it could not authenticate.
    if (!about(document, asked) && !silent(document)) return unusable("another_request");
    return { kind: "refused", code, known: known !== undefined, custody_id, registered };
  }
  if (exit !== 0) return unusable("exit_code");
  if (!about(document, asked)) return unusable("another_request");
  const { read: reads, result: shape } = described(asked.operation);
  if (!shape(result)) return unusable("not_a_result");
  if (reads && custody_id === null) return unusable("no_custody_record");
  const why = differs(asked, result as unknown as Results);
  return why ? unusable(why) : { kind: "served", custody_id, result };
}
const about = (r: Response, asked: Asked) =>
  r.access_id === asked.access_id && r.attempt === asked.attempt && r.operation === asked.operation;
const silent = (r: Response) => r.access_id === null && r.attempt === null && r.operation === null;
interface Results {
  readonly items?: readonly { readonly envelope: Json }[];
  readonly item?: { readonly envelope: Json };
  readonly entries?: readonly unknown[];
  readonly registered?: { readonly scope_version: string; readonly scope_digest: string };
}
// What the shape of a result cannot say about it.
function differs(asked: Asked, result: Results) {
  const { operation, query } = asked;
  const items = result.items ?? (result.item ? [result.item] : []);
  if (!items.every((i) => isEnvelope(i.envelope))) return "not_an_envelope";
  const limit = query.limit as number | undefined;
  if (limit !== undefined && (result.items ?? result.entries ?? []).length > limit)
    return "more_than_asked";
  if (operation === "case_scope.register") {
    // An old version that is sent again is answered with the newest one.
    const { scope_version, scope_digest } = result.registered!;
    const newer = BigInt(scope_version) > BigInt(asked.scope_version);
    if (!newer && (scope_version !== asked.scope_version || scope_digest !== asked.scope_digest))
      return "another_scope";
  }
  if (operation === "case_scope.confirm_sources") {
    const { scope_version, scope_digest } = result.registered!;
    if (scope_version !== asked.scope_version || scope_digest !== asked.scope_digest)
      return "another_scope";
  }
  return;
}
