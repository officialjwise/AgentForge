// What somebody is asked to agree to, and its fingerprint. A vote names this fingerprint, so it is about this
// call, shown in this way, under these terms.
import { createHash } from "node:crypto";
import schema from "@agentforge/contracts/policy/approval-request.v1.schema.json" with { type: "json" };
import type { ApprovalRequest, Shown } from "@agentforge/contracts/policy/v1";
import { actions } from "./actions.ts";
import { binding, sealed, type Binding } from "./binding.ts";
import type { Call } from "./call.ts";
import { canonical, forArguments, frozen, Refused, type Json } from "./canonical.ts";
import { reader } from "./check.ts";
// As the runtime hashes its content (ADR-0024): the tag and the text, each with its length before it.
export function contentHash(tag: string, text: string) {
  const before = Buffer.alloc(4),
    between = Buffer.alloc(8);
  before.writeUInt32BE(Buffer.byteLength(tag));
  between.writeBigUInt64BE(BigInt(Buffer.byteLength(text)));
  const hash = createHash("sha256").update(before).update(tag).update(between).update(text);
  return "sha256:" + hash.digest("hex");
}
const commandIn = (content: Json) =>
  Object((Object(content) as { readonly command?: Json }).command) as {
    readonly mode?: Json;
    readonly input?: Json;
  };
// Reads the content of a step, and refuses one that is not what the hash of the runtime is about, or that
// starts in another way than the call says. A command that says nothing about it is a program.
export function contentOf(call: Call, content: unknown): Json {
  const { hash_tag, starts } = actions[call.action];
  if (hash_tag === null) throw new Refused("content_not_possible", "/content");
  const text = canonical(content, forArguments, "/content");
  const { request_hash } = call.arguments as { readonly request_hash: string };
  if (contentHash(hash_tag, text) !== request_hash)
    throw new Refused("content_differs", "/content");
  const read = frozen<Json>(text),
    { mode = "program" } = commandIn(read);
  if (starts && mode !== call.starts) throw new Refused("content_differs", "/starts");
  return read;
}
// Everything that the approver sees about the call.
export function shown(
  call: Call,
  content: unknown,
  reasons: Shown["reasons"],
): { readonly shown: Shown } & Binding {
  const said = JSON.parse(binding(call).text) as object,
    inside = actions[call.action].hash_tag === null ? null : contentOf(call, content);
  const made = sealed({
    call: said,
    content: inside,
    reasons,
    notes: [
      ...(inside !== null && commandIn(inside).input !== undefined ? ["input_not_shown"] : []),
      ...(call.starts === "none" ? [] : ["program_not_recognized"]),
    ],
  });
  return { shown: frozen(made.text), ...made };
}
const read = reader<ApprovalRequest>(schema);
export function approval(request: ApprovalRequest): Binding {
  const { text, value } = read(request, forArguments);
  // The same persons in another order are no other request. The roles keep the order of the decision.
  if (value.asked_by.some((id, i, all) => i > 0 && all[i - 1]! >= id))
    throw new Refused("not_sorted", "/asked_by");
  return sealed(JSON.parse(text) as Json);
}
