// Holds a request against its fingerprints. The process for decisions writes it and a person agrees to it here,
// so this process makes both hashes again and shows nothing that does not fit.
import type { ApprovalRequest, Shown } from "@agentforge/contracts/policy/v1";
import { approval, canonical, sha256, type Limits } from "@agentforge/policy-engine";
import type { Approval } from "../../authz/access";
import type { Vault } from "../../common/crypto";
import { external } from "../../common/ids";
import { utc } from "../../common/time";
// As much as the engine lets into one of them.
const room: Limits = { depth: 40, bytes: 1024 * 1024, values: 50_000 };
// The request as it is agreed to, or undefined if a column says something else than its text. Two members are
// in no column that this process can read; the fingerprint covers them as well.
export function documentOf(a: Approval): ApprovalRequest | undefined {
  try {
    const { nonce, decision_id } = JSON.parse(a.request) as ApprovalRequest;
    const request = {
      domain: "agentforge/approval-request/v1",
      approval_id: external("apr", a.id),
      decision_id,
      tenant_id: external("tnt", a.tenant_id),
      project_id: a.project_id && external("prj", a.project_id),
      call_hash: a.call_hash,
      shown_hash: a.shown_hash,
      asked_by: a.asked_by.map((id) => external("usr", id)),
      approver_role: a.approver_role as ApprovalRequest["approver_role"],
      approver_count: a.approver_count,
      separation_of_duties: true,
      require_mfa_fresh: a.require_mfa_fresh,
      opened_at: utc(a.opened_at),
      expires_at: utc(a.expires_at),
      nonce,
    } as const;
    const { text, hash } = approval(request);
    return hash === a.hash && text === a.request ? request : undefined;
  } catch {
    return;
  }
}
// What the approver sees, or undefined if it cannot be opened, is not what the request names, or shows another
// call than the one to which the permission will be bound.
export function contentsOf(vault: Vault, a: Approval, sealed: Buffer): Shown | undefined {
  const shown = vault.open<Shown>("approval", external("apr", a.id), sealed);
  if (!shown) return;
  try {
    const fits =
      sha256(canonical(shown, room)) === a.shown_hash &&
      sha256(canonical(shown.call, room)) === a.call_hash;
    return fits ? shown : undefined;
  } catch {
    return;
  }
}
