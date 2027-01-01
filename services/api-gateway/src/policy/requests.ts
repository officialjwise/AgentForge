// Requests to agree to a step. A question opens one, votes and time decide about it, and here it ends when it
// does not cover its step any more or its run is over (exchange-v1.md, sections 4 to 6).
import { randomBytes } from "node:crypto";
import type { ApprovalRequest, Decision, Question, Shown } from "@agentforge/contracts/policy/v1";
import { approval, binding, shown, type Call, type LoadedBundle } from "@agentforge/policy-engine";
import type { PoolClient } from "pg";
import type { Vault } from "../common/crypto";
import { external, internal } from "../common/ids";
import type { Refusal } from "./question";
export type Standing =
  "open" | "agreed" | "refused" | "withdrawn" | "ended" | "run_ended" | "outdated" | "used";
// What a program is told about a request that is over. One that it does not know is no yes either.
const over: Readonly<Record<Exclude<Standing, "open" | "agreed">, Refusal>> = {
  refused: "approval_refused",
  withdrawn: "approval_withdrawn",
  ended: "approval_ended",
  run_ended: "approval_withdrawn",
  outdated: "approval_outdated",
  used: "approval_used",
};
export const whyOver = (state: Standing): Refusal | undefined =>
  state === "open" || state === "agreed" ? undefined : over[state];
export interface Request {
  readonly id: string;
  readonly state: Standing;
  readonly call_hash: string;
  readonly shown_hash: string;
  readonly approver_role: readonly string[];
  readonly approver_count: number;
  readonly require_mfa_fresh: boolean;
  readonly opened_at: Date;
  readonly expires_at: Date;
}
// What the approver would see now, and under which terms.
export interface Terms {
  readonly call_hash: string;
  readonly approver_role: readonly string[];
  readonly approver_count: number;
  readonly require_mfa_fresh: boolean;
  readonly seconds: number;
}
export function termsOf(call: Call, { obligations: o }: Decision): Terms {
  const { approver_role, approver_count, approval_valid_seconds } = o;
  if (!approver_role?.length || !approver_count || !approval_valid_seconds)
    throw Error("A decision that somebody has to agree without its terms");
  return {
    call_hash: binding(call).hash,
    approver_role,
    approver_count,
    require_mfa_fresh: o.require_mfa_fresh === true,
    seconds: approval_valid_seconds,
  };
}
// Whether what somebody agrees to there is still what would be asked of them now.
export const covers = (r: Request, now: Terms, shown_hash?: string) =>
  r.call_hash === now.call_hash &&
  (shown_hash === undefined || r.shown_hash === shown_hash) &&
  r.approver_role.join() === now.approver_role.join() &&
  r.approver_count === now.approver_count &&
  r.require_mfa_fresh === now.require_mfa_fresh &&
  r.expires_at.getTime() - r.opened_at.getTime() <= now.seconds * 1000;
// Starting and resuming a run are the only steps whose attempt can be over before somebody has agreed.
export const endable = (action: string) => action === "run.create" || action === "run.resume";
// The first of all locks, for whoever asks about an attempt and whoever says that it is over. Without it each
// of them could miss the other one, and a request would stay open for an attempt that is over.
export const holdAttempt = (tx: PoolClient, attempt: string) =>
  tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,4))", [attempt]);
export async function isOver(tx: PoolClient, attempt: string, program: string) {
  const { rowCount } = await tx.query(
    `SELECT 1 FROM policy.endings WHERE attempt_id=$1 AND program_id=$2 AND tenant_id=control.scope()`,
    [attempt, program],
  );
  return !!rowCount;
}
// Locks the request that belongs to a record, right after the record itself.
export async function holdRequest(tx: PoolClient, asked: string) {
  const { rows } = await tx.query<{ id: string }>(
    "SELECT id FROM policy.approvals WHERE asked_id=$1 AND tenant_id=control.scope() FOR UPDATE",
    [asked],
  );
  return rows[0]?.id;
}
// A statement of its own, after all locks: it sees every vote that somebody has cast meanwhile.
export async function requestAt(tx: PoolClient, id: string, now: Date) {
  const { rows } = await tx.query<Request>(
    `SELECT id,policy.state_of(id,$2) AS state,call_hash,shown_hash,approver_role,approver_count,
 require_mfa_fresh,opened_at,expires_at FROM policy.approvals WHERE id=$1 AND tenant_id=control.scope()`,
    [id, now],
  );
  return rows[0]!;
}
// Ends it and deletes what it showed. Only one that is open or agreed can still get this end.
export async function end(tx: PoolClient, id: string, as: "outdated" | "run_ended") {
  const { rowCount } = await tx.query(
    "UPDATE policy.approvals SET closed_as=$2 WHERE id=$1 AND tenant_id=control.scope()",
    [id, as],
  );
  if (rowCount !== 1) throw Error("The request is gone");
  await tx.query("DELETE FROM policy.shown WHERE approval_id=$1 AND tenant_id=control.scope()", [
    id,
  ]);
}
// The sentence of every rule that wants somebody to agree. The contract has room for this many. Whatever is left
// out stands in the decision.
const longest = 100;
function sentences({ reasons }: Decision, platform: LoadedBundle, tenant?: LoadedBundle) {
  return reasons
    .flatMap(({ source, code }): Shown["reasons"] => {
      const from = source === "platform" ? platform : source === "tenant" ? tenant : undefined;
      const rule = from?.bundle.rules.find((r) => r.id === code && r.effect === "require_approval");
      return rule ? [{ code, reason: rule.reason }] : [];
    })
    .slice(0, longest);
}
export const show = (
  call: Call,
  content: unknown,
  decision: Decision,
  platform: LoadedBundle,
  tenant?: LoadedBundle,
) => shown(call, content, sentences(decision, platform, tenant));
export interface Opening {
  readonly request: ApprovalRequest;
  readonly text: string;
  readonly hash: string;
  readonly shown: Shown;
  readonly opened: Date;
  readonly ends: Date;
}
export function opening(
  q: Question,
  decision_id: string,
  terms: Terms,
  seen: ReturnType<typeof show>,
  opened: Date,
  ends: Date,
  time: (at: Date) => string,
): Opening {
  const request: ApprovalRequest = {
    domain: "agentforge/approval-request/v1",
    approval_id: external("apr"),
    decision_id,
    tenant_id: q.tenant_id,
    project_id: q.project_id,
    call_hash: terms.call_hash,
    shown_hash: seen.hash,
    // The person who asked. An agent and a handoff will add others, and none of them can agree.
    asked_by: [q.principal_id],
    approver_role: terms.approver_role as ApprovalRequest["approver_role"],
    approver_count: terms.approver_count,
    separation_of_duties: true,
    require_mfa_fresh: terms.require_mfa_fresh,
    opened_at: time(opened),
    expires_at: time(ends),
    nonce: randomBytes(16).toString("hex"),
  };
  return { request, ...approval(request), shown: seen.shown, opened, ends };
}
// Comes after the decision out of which it is made. This process cannot read back what it seals here.
export async function open(
  tx: PoolClient,
  vault: Vault,
  q: Question,
  program: string,
  asked: string,
  { request: r, text, hash, shown, opened, ends }: Opening,
) {
  const id = internal("apr", r.approval_id),
    tenant = internal("tnt", r.tenant_id);
  await tx.query(
    `INSERT INTO policy.approvals (id,tenant_id,project_id,program_id,question_id,decision_id,asked_id,action,
 run_id,attempt_id,call_hash,shown_hash,request,hash,asked_by,approver_role,approver_count,require_mfa_fresh,
 opened_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
    [
      id,
      tenant,
      r.project_id === null ? null : internal("prj", r.project_id),
      program,
      q.question_id,
      internal("pdc", r.decision_id),
      asked,
      q.action,
      q.run_id ?? null,
      q.attempt_id ?? null,
      r.call_hash,
      r.shown_hash,
      text,
      hash,
      r.asked_by.map((who) => internal("usr", who)),
      r.approver_role,
      r.approver_count,
      r.require_mfa_fresh,
      opened,
      ends,
    ],
  );
  await tx.query(
    "INSERT INTO policy.shown (approval_id,tenant_id,sealed,expires_at) VALUES ($1,$2,$3,$4)",
    [id, tenant, vault.seal("approval", r.approval_id, shown), ends],
  );
}
