// The fingerprint of one exact call. An approval is bound to it, so agreeing to one call never lets another
// one through. Draft: the form can still change until the first program stores one.
import { canonical, Refused, sha256 } from "./canonical.ts";
import { isCall, type Call } from "./call.ts";
export interface Binding {
  readonly text: string;
  readonly hash: string;
}
export function binding(call: Call): Binding {
  if (!isCall(call)) throw new Refused("invalid_call");
  const text = canonical(
    {
      domain: "agentforge/approval-binding/v1",
      tenant_id: call.tenant.id,
      principal_id: call.subject.principal_id,
      principal_type: call.subject.type,
      action: call.action,
      starts: call.starts,
      tool: call.tool,
      arguments: call.arguments,
      resources: call.resources,
      environment: call.environment,
      run_id: call.run?.run_id ?? null,
      attempt_id: call.run?.attempt_id ?? null,
    },
    // Every part has passed limits of its own already.
    { depth: 40, bytes: 1024 * 1024, values: 50_000 },
  );
  return { text, hash: sha256(text) };
}
