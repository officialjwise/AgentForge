// The fingerprint of one exact call. An approval is bound to it, so agreeing to one call never lets another
// one through. Draft: the form can still change until the first program stores one.
import { actions } from "./actions.ts";
import { canonical, Refused, sha256, type Limits } from "./canonical.ts";
import { isCall, type Call } from "./call.ts";
export interface Binding {
  readonly text: string;
  readonly hash: string;
}
// Every part has passed limits of its own already.
const room: Limits = { depth: 40, bytes: 1024 * 1024, values: 50_000 };
export function sealed(value: unknown, limits = room): Binding {
  const text = canonical(value, limits);
  return { text, hash: sha256(text) };
}
function members(call: Call) {
  if (!isCall(call)) throw new Refused("invalid_call");
  return {
    tenant_id: call.tenant.id,
    project_id: call.project_id,
    principal_id: call.subject.principal_id,
    principal_type: call.subject.type,
    action: call.action,
    starts: call.starts,
    tool: call.tool,
    arguments: call.arguments,
    resources: call.resources,
    environment: call.environment,
  };
}
export const binding = (call: Call): Binding =>
  sealed({
    domain: "agentforge/approval-binding/v1",
    ...members(call),
    run_id: call.run?.run_id ?? null,
    attempt_id: call.run?.attempt_id ?? null,
  });
// The same without a run or an attempt that did not exist yet when the person asked. Every other part has to
// be the same later, or the record that they asked is about something else.
export function asking(call: Call): Binding {
  const said = members(call),
    { run } = actions[call.action];
  return sealed({
    domain: "agentforge/asked-call/v1",
    ...said,
    ...(run === "for_permission" ? {} : { run_id: call.run?.run_id ?? null }),
    ...(run.endsWith("for_permission") ? {} : { attempt_id: call.run?.attempt_id ?? null }),
  });
}
