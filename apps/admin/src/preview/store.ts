"use client";

import { useSyncExternalStore } from "react";
import {
  activeRevision,
  effectiveValue,
  governingRow,
  validateValue,
  type ConfigEntry,
} from "@/domain/config";
import {
  CODE_TEXT,
  decideApprove,
  decideGrant,
  decideInitiate,
  grantRow,
  initialProposalState,
  type ApproverPool,
  type DecisionCode,
} from "@/domain/decide";
import { matrixRow } from "@/domain/matrix";
import { ROLES, type RoleId } from "@/domain/roles";
import type {
  Approval,
  ApprovalKind,
  ApprovalTarget,
  AuditEntry,
  BreakGlassRequest,
  Principal,
} from "@/domain/types";
import { APPROVALS, AUDIT, CONSENTS, ORGANIZATIONS, PERSONAS, STAFF, TICKETS } from "./fixtures";
import {
  ABUSE_CASES,
  ADJUSTMENTS,
  AGENT_RELEASES,
  CONFIG,
  EVALUATIONS,
  INCIDENTS,
  MAINTENANCE,
  MODELS,
  PLANS,
  POOLS,
  RELEASES,
  ROLLOUTS,
  ROUTING_VERSIONS,
  SECURITY_EVENTS,
  TOOLS,
} from "./fixtures-ops";

/**
 * The resettable preview state. It lives in this browser's localStorage under one key and holds
 * only synthetic records. It is not a session and grants nothing: selecting a persona changes which
 * synthetic principal the simulated decisions are made for, nothing else.
 */
export const PREVIEW_STORAGE_KEY = "af-admin-preview";
const VERSION = 6;

function seed() {
  return structuredClone({
    version: VERSION,
    personaRole: "platform_owner" as RoleId,
    pool: "dual" as ApproverPool,
    staff: STAFF,
    orgs: ORGANIZATIONS,
    approvals: APPROVALS,
    audit: AUDIT,
    consents: CONSENTS,
    tickets: TICKETS,
    config: CONFIG,
    pools: POOLS.map((p) => ({ ...p })),
    incidents: INCIDENTS,
    maintenance: MAINTENANCE,
    tools: TOOLS.map((t) => ({ ...t })) as Array<{
      id: string;
      name: string;
      server: string;
      version: string;
      digest: string;
      state: "approved" | "drifted" | "not_approved";
    }>,
    securityEvents: SECURITY_EVENTS.map((e) => ({ ...e })) as Array<
      Omit<(typeof SECURITY_EVENTS)[number], "state"> & {
        state: "open" | "closed" | "acknowledged";
      }
    >,
    abuse: ABUSE_CASES.map((a) => ({ ...a })) as Array<{
      id: string;
      org: string;
      opened: string;
      state: "triage" | "contained" | "closed";
      containment: string;
      reviewer: string | null;
    }>,
    plans: PLANS.map((p) => ({ ...p })) as Array<{
      id: string;
      name: string;
      seatPrice: null;
      status: "draft" | "in_review" | "approved";
      revision: number;
    }>,
    adjustments: ADJUSTMENTS,
    rollouts: ROLLOUTS,
    evaluations: EVALUATIONS,
    routing: ROUTING_VERSIONS.map((r) => ({ ...r })) as Array<{
      version: string;
      state: "active" | "candidate" | "staged" | "superseded";
      digest: string;
      reviewed: string;
    }>,
    models: MODELS.map((m) => ({ ...m })) as Array<{
      id: string;
      provider: string;
      model: string;
      state: "active" | "disabled";
      dataRegion: string;
    }>,
    releases: RELEASES,
    agents: AGENT_RELEASES,
    breakGlass: [] as BreakGlassRequest[],
    readNotifications: [] as string[],
  });
}

export type PreviewState = ReturnType<typeof seed>;

let state: PreviewState | null = null;
const listeners = new Set<() => void>();

function load(): PreviewState {
  if (state) return state;
  try {
    const raw = window.localStorage.getItem(PREVIEW_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PreviewState;
      // A stored value from another version, or with a persona that is not one of the nine roles,
      // falls back to the seed rather than reaching the shell.
      if (
        parsed &&
        parsed.version === VERSION &&
        PERSONAS.some((p) => p.role === parsed.personaRole)
      ) {
        state = parsed;
        return state;
      }
    }
  } catch {
    // A corrupt or foreign value falls back to the seed.
  }
  state = seed();
  try {
    window.localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage disabled: the preview still works for this page view.
  }
  return state;
}

function commit(next: PreviewState) {
  state = next;
  try {
    window.localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or disabled: the preview still works for this page view.
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREVIEW_STORAGE_KEY) {
      state = null;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The preview state, or null during server rendering and before hydration (rendered as loading). */
export function usePreviewState(): PreviewState | null {
  return useSyncExternalStore(subscribe, load, () => null);
}

/* ------------------------------------------------------------------------------------------ */

export interface Outcome {
  ok: boolean;
  code: DecisionCode;
  message: string;
  approvalId?: string;
  auditId?: string;
}

const now = () => new Date().toISOString();

function nextNumber(ids: string[], prefix: string): number {
  return (
    ids.reduce((max, id) => {
      const n = Number(id.replace(prefix, ""));
      return Number.isFinite(n) && n > max ? n : max;
    }, 0) + 1
  );
}

export function actorOf(s: PreviewState): Principal {
  const persona = PERSONAS.find((p) => p.role === s.personaRole) ?? PERSONAS[0]!;
  return s.staff.find((p) => p.id === persona.principalId) ?? s.staff[0]!;
}

function roleText(p: Principal) {
  return p.roles.map((r) => ROLES[r].label).join(" + ") || "no role";
}

function audit(
  s: PreviewState,
  entry: Omit<AuditEntry, "id" | "seq" | "at" | "correlationId" | "roleInEffect" | "actorId"> & {
    actor: Principal;
  },
): string {
  const seq = s.audit.reduce((m, a) => Math.max(m, a.seq), 0) + 1;
  const id = `AUD-${String(seq).padStart(5, "0")}`;
  const { actor, ...rest } = entry;
  s.audit.push({
    id,
    seq,
    at: now(),
    actorId: actor.id,
    roleInEffect: roleText(actor),
    correlationId: `cor-${(seq * 7919 + Date.now()).toString(16).slice(-6)}`,
    ...rest,
  });
  return id;
}

/** Runs a mutation on a draft copy and commits it. */
function mutate(fn: (draft: PreviewState) => Outcome): Outcome {
  const draft = structuredClone(load());
  const out = fn(draft);
  commit(draft);
  return out;
}

function denied(
  s: PreviewState,
  actor: Principal,
  action: string,
  row: number | null,
  code: DecisionCode,
  message: string,
  target: string,
): Outcome {
  const auditId = audit(s, {
    actor,
    action: `Attempted: ${action}`,
    row,
    cls: row ? matrixRow(row).cls : "—",
    outcome: "denied",
    code,
    target,
  });
  return { ok: false, code, message, auditId };
}

/* Persona and preview controls ------------------------------------------------------------- */

export function setPersona(role: RoleId) {
  const s = structuredClone(load());
  s.personaRole = role;
  commit(s);
}

export function setApproverPool(pool: ApproverPool) {
  const s = structuredClone(load());
  s.pool = pool;
  commit(s);
}

export function resetPreview() {
  const keep = load().personaRole;
  const fresh = seed();
  fresh.personaRole = keep;
  commit(fresh);
}

export function markNotificationsRead(ids: string[]) {
  const s = structuredClone(load());
  s.readNotifications = Array.from(new Set([...s.readNotifications, ...ids]));
  commit(s);
}

/* Generic proposal machinery --------------------------------------------------------------- */

interface ProposalInput {
  kind: ApprovalKind;
  row: number;
  title: string;
  summary: string;
  reason: string;
  target: ApprovalTarget;
  change?: Approval["change"];
  ref?: Record<string, string>;
}

function createProposal(s: PreviewState, actor: Principal, input: ProposalInput): Outcome {
  const m = matrixRow(input.row);
  const cls: "B" | "C" = m.cls === "C" ? "C" : "B";
  const init = initialProposalState(cls, input.row, actor.id, s.staff, s.pool);
  const id = `APR-${nextNumber(
    s.approvals.map((a) => a.id),
    "APR-",
  )}`;
  s.approvals.push({
    id,
    kind: input.kind,
    row: input.row,
    cls,
    title: input.title,
    summary: input.summary,
    proposerId: actor.id,
    state: init.state,
    mode: init.mode,
    reason: input.reason,
    createdAt: now(),
    target: input.target,
    change: input.change,
    ref: input.ref,
    ...(init.state === "refused_no_independent_approver"
      ? { decidedAt: now(), decisionReason: init.decision.message }
      : {}),
  });
  const auditId = audit(s, {
    actor,
    action:
      init.state === "refused_no_independent_approver"
        ? `Proposal refused: ${input.title}`
        : `Proposed: ${input.title}`,
    row: input.row,
    cls,
    outcome: init.state === "refused_no_independent_approver" ? "refused" : "proposed",
    code: init.decision.code,
    reason: input.reason,
    target: input.target.label,
    approvalId: id,
    before: input.change?.map((c) => `${c.field}: ${c.before}`).join("; "),
    after: input.change?.map((c) => `${c.field}: ${c.after}`).join("; "),
  });
  return {
    ok: init.decision.ok,
    code: init.decision.code,
    message: init.decision.message,
    approvalId: id,
    auditId,
  };
}

export function propose(input: ProposalInput): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const d = decideInitiate(actor, input.row);
    if (!d.ok)
      return denied(s, actor, input.title, input.row, d.code, d.message, input.target.label);
    return createProposal(s, actor, input);
  });
}

function applyEffect(s: PreviewState, a: Approval): string {
  const ref = a.ref ?? {};
  switch (a.kind) {
    case "role_grant": {
      const p = s.staff.find((x) => x.id === ref.principalId);
      if (p && ref.role) p.roles.push(ref.role as RoleId);
      return `${p?.name ?? "Principal"} now holds ${ROLES[ref.role as RoleId]?.label ?? ref.role}.`;
    }
    case "config_change":
    case "config_rollback": {
      const entry = s.config.find((c) => c.key === ref.key);
      if (!entry) return "Configuration entry not found.";
      for (const r of entry.revisions) if (r.state === "active") r.state = "superseded";
      const rev = entry.revisions.find((r) => String(r.rev) === ref.rev);
      if (rev) rev.state = "active";
      entry.source = "platform";
      return `${entry.key} revision ${ref.rev} is active.`;
    }
    case "finance_adjustment": {
      const adj = s.adjustments.find((x) => x.id === ref.adjustmentId);
      if (adj) adj.state = "posted";
      return `${ref.adjustmentId} posted to the synthetic ledger; reconciliation pending.`;
    }
    case "plan_definition": {
      const plan = s.plans.find((x) => x.id === ref.planId);
      if (plan) {
        plan.status = "approved";
        plan.revision += 1;
      }
      return `${plan?.name ?? "Plan"} revision ${plan?.revision ?? ""} approved (a working hypothesis; no price is recorded).`;
    }
    case "rollout_stage":
    case "rollout_activate":
    case "rollout_rollback": {
      const ro = s.rollouts.find((x) => x.id === ref.rolloutId);
      if (!ro) return "Rollout not found.";
      const to = s.routing.find((r) => r.version === ro.to);
      const from = s.routing.find((r) => r.version === ro.from);
      if (a.kind === "rollout_stage") {
        ro.stage = "staged";
        if (to) to.state = "staged";
      } else if (a.kind === "rollout_activate") {
        ro.stage = "active";
        if (to) to.state = "active";
        if (from) from.state = "superseded";
        const entry = s.config.find((c) => c.key === "ai.routing.defaultProfile");
        if (entry) {
          for (const r of entry.revisions) if (r.state === "active") r.state = "superseded";
          entry.revisions.push({
            rev: entry.revisions.reduce((m, r) => Math.max(m, r.rev), 0) + 1,
            value: `routing-default ${ro.to}`,
            at: now(),
            actorId: a.proposerId,
            reason: a.reason,
            approvalId: a.id,
            state: "active",
          });
        }
      } else {
        ro.stage = "rolled_back";
        if (to) to.state = "candidate";
        if (from) from.state = "active";
        const entry = s.config.find((c) => c.key === "ai.routing.defaultProfile");
        if (entry) {
          for (const r of entry.revisions) if (r.state === "active") r.state = "superseded";
          entry.revisions.push({
            rev: entry.revisions.reduce((m, r) => Math.max(m, r.rev), 0) + 1,
            value: `routing-default ${ro.from}`,
            at: now(),
            actorId: a.proposerId,
            reason: a.reason,
            approvalId: a.id,
            state: "active",
            rollbackOf: 7,
          });
        }
      }
      ro.history.push({
        at: now(),
        actorId: a.approverId ?? a.proposerId,
        text: `${a.title}: approved and applied.`,
      });
      return `Rollout ${ro.id} is ${ro.stage.replace("_", " ")}.`;
    }
    case "release_promotion": {
      const rel = s.releases.find((x) => x.id === ref.releaseId);
      for (const r of s.releases)
        if (r.channel === "stable" && r.state === "current") r.state = "superseded";
      if (rel) {
        rel.channel = "stable";
        rel.rollout = "stable channel (metadata)";
      }
      return `${rel?.version ?? "Release"} is the current stable metadata. Nothing was distributed.`;
    }
    case "org_reinstate": {
      const org = s.orgs.find((x) => x.id === ref.orgId);
      if (org) {
        org.status = "active";
        delete org.suspension;
      }
      return `${org?.name ?? "Organization"} reinstated.`;
    }
    case "tool_pin": {
      const tool = s.tools.find((x) => x.id === ref.toolId);
      if (tool) tool.state = "approved";
      return `${tool?.name ?? "Tool"} pin approved at the new digest.`;
    }
    case "capacity_raise": {
      const pool = s.pools.find((x) => x.id === ref.poolId);
      if (pool && ref.ceiling) pool.ceiling = Number(ref.ceiling);
      return `${pool?.id ?? "Pool"} ceiling raised.`;
    }
    case "model_reenable": {
      const m = s.models.find((x) => x.id === ref.modelId);
      if (m) m.state = "active";
      return `${m?.model ?? "Model"} re-enabled after review.`;
    }
    case "agent_manifest": {
      const ag = s.agents.find((x) => x.id === ref.agentId);
      if (ag) {
        for (const other of s.agents)
          if (other.id === ag.id && other !== ag && other.state === "active")
            other.state = "staged";
        ag.state = "active";
      }
      return `${ag?.id ?? "Agent"} ${ag?.version ?? ""} manifest is active.`;
    }
    case "break_glass": {
      const bg = s.breakGlass.find((x) => x.approvalId === a.id);
      if (bg) bg.state = "blocked_no_maximum";
      return "Approved, but no grant is issued: the break-glass maximum duration is an owner decision (OD-19) with no value, so issuance fails closed. The console has no content viewer.";
    }
    case "audit_export":
    case "data_export":
      return "Export approved. The preview produces no file: exports use fixed redacted schemas from 3C.";
    default:
      return "Applied.";
  }
}

function revertOnReject(s: PreviewState, a: Approval) {
  const ref = a.ref ?? {};
  if (a.kind === "config_change" || a.kind === "config_rollback") {
    const entry = s.config.find((c) => c.key === ref.key);
    const rev = entry?.revisions.find((r) => String(r.rev) === ref.rev);
    if (rev) rev.state = "rejected";
  }
  if (a.kind === "finance_adjustment") {
    const adj = s.adjustments.find((x) => x.id === ref.adjustmentId);
    if (adj) adj.state = "rejected";
  }
  if (a.kind.startsWith("rollout_")) {
    const ro = s.rollouts.find((x) => x.id === ref.rolloutId);
    if (ro) {
      ro.stage =
        a.kind === "rollout_stage" ? "draft" : a.kind === "rollout_activate" ? "staged" : "active";
      ro.history.push({
        at: now(),
        actorId: a.approverId ?? a.proposerId,
        text: `${a.title}: rejected.`,
      });
    }
  }
  if (a.kind === "plan_definition") {
    const plan = s.plans.find((x) => x.id === ref.planId);
    if (plan) plan.status = "draft";
  }
  if (a.kind === "break_glass") {
    const bg = s.breakGlass.find((x) => x.approvalId === a.id);
    if (bg) bg.state = a.state === "cancelled" ? "cancelled" : "rejected";
  }
}

export function approve(approvalId: string, reason: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const a = s.approvals.find((x) => x.id === approvalId);
    if (!a) return { ok: false, code: "invalid_value", message: "Approval not found." };
    if (a.state !== "proposed")
      return denied(
        s,
        actor,
        `approve ${a.id}`,
        a.row,
        "invalid_value",
        `This proposal is ${a.state.replace(/_/g, " ")} and cannot be approved.`,
        a.id,
      );
    const d = decideApprove(actor, a);
    if (!d.ok)
      return denied(s, actor, `approve ${a.id}`, d.row ?? a.row, d.code, d.message, a.target.label);
    a.state = "approved";
    a.approverId = actor.id;
    a.decidedAt = now();
    a.decisionReason = reason;
    audit(s, {
      actor,
      action: `Approved: ${a.title}`,
      row: a.row,
      cls: a.cls,
      outcome: "approved",
      code: "allowed",
      reason,
      target: a.target.label,
      approvalId: a.id,
    });
    const effect = applyEffect(s, a);
    a.state = "executed";
    const auditId = audit(s, {
      actor,
      action: `Executed: ${a.title}`,
      row: a.row,
      cls: a.cls,
      outcome: "executed",
      code: "allowed",
      target: a.target.label,
      approvalId: a.id,
      before: a.change?.map((c) => `${c.field}: ${c.before}`).join("; "),
      after: a.change?.map((c) => `${c.field}: ${c.after}`).join("; "),
    });
    return {
      ok: true,
      code: "allowed",
      message: `Approved and executed (simulated). ${effect}`,
      approvalId: a.id,
      auditId,
    };
  });
}

export function reject(approvalId: string, reason: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const a = s.approvals.find((x) => x.id === approvalId);
    if (!a) return { ok: false, code: "invalid_value", message: "Approval not found." };
    if (a.state !== "proposed" && a.state !== "cooling_off")
      return denied(
        s,
        actor,
        `reject ${a.id}`,
        a.row,
        "invalid_value",
        `This proposal is ${a.state.replace(/_/g, " ")}.`,
        a.id,
      );
    const d = decideApprove(actor, a);
    if (!d.ok)
      return denied(
        s,
        actor,
        `reject ${a.id}`,
        d.row ?? a.row,
        d.code,
        d.message.replace("approve", "decide on"),
        a.target.label,
      );
    a.state = "rejected";
    a.approverId = actor.id;
    a.decidedAt = now();
    a.decisionReason = reason;
    revertOnReject(s, a);
    const auditId = audit(s, {
      actor,
      action: `Rejected: ${a.title}`,
      row: a.row,
      cls: a.cls,
      outcome: "rejected",
      code: "allowed",
      reason,
      target: a.target.label,
      approvalId: a.id,
    });
    return {
      ok: true,
      code: "allowed",
      message: "Rejected (simulated). Nothing was applied.",
      approvalId: a.id,
      auditId,
    };
  });
}

export function cancel(approvalId: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const a = s.approvals.find((x) => x.id === approvalId);
    if (!a) return { ok: false, code: "invalid_value", message: "Approval not found." };
    if (a.proposerId !== actor.id)
      return denied(
        s,
        actor,
        `cancel ${a.id}`,
        a.row,
        "role_not_permitted",
        "Only the proposer can cancel a proposal.",
        a.id,
      );
    if (a.state !== "proposed" && a.state !== "cooling_off")
      return denied(
        s,
        actor,
        `cancel ${a.id}`,
        a.row,
        "invalid_value",
        `This proposal is ${a.state.replace(/_/g, " ")}.`,
        a.id,
      );
    a.state = "cancelled";
    a.decidedAt = now();
    revertOnReject(s, a);
    const auditId = audit(s, {
      actor,
      action: `Cancelled: ${a.title}`,
      row: a.row,
      cls: a.cls,
      outcome: "cancelled",
      code: "allowed",
      target: a.target.label,
      approvalId: a.id,
    });
    return {
      ok: true,
      code: "allowed",
      message: "Proposal cancelled (simulated).",
      approvalId: a.id,
      auditId,
    };
  });
}

/** Records an attempt the console offers only so the denial can be seen (journeys and tests). */
export function attempt(action: string, row: number, target: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const d = decideInitiate(actor, row);
    if (!d.ok) return denied(s, actor, action, row, d.code, d.message, target);
    const auditId = audit(s, {
      actor,
      action,
      row,
      cls: matrixRow(row).cls,
      outcome: "allowed",
      code: "allowed",
      target,
    });
    return { ok: true, code: "allowed", message: "Allowed by the matrix (simulated).", auditId };
  });
}

/* Specific actions ------------------------------------------------------------------------- */

export function proposeRoleGrant(targetId: string, role: RoleId, reason: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const target = s.staff.find((p) => p.id === targetId);
    const row = grantRow(role);
    if (!target) return { ok: false, code: "invalid_value", message: "Staff member not found." };
    const title = `Grant ${ROLES[role].label} to ${target.name}`;
    const g = decideGrant(actor, target, role);
    if (!g.ok) return denied(s, actor, title, g.row ?? row, g.code, g.message, target.name);
    const d = decideInitiate(actor, row);
    if (!d.ok) return denied(s, actor, title, row, d.code, d.message, target.name);
    return createProposal(s, actor, {
      kind: "role_grant",
      row,
      title,
      summary:
        row === 8
          ? "Row 8: a high-risk privilege grant needs a genuinely independent approver (class C)."
          : "Row 7: a staff appointment needs a second approver (class B).",
      reason,
      target: { kind: "principal", id: target.id, label: target.name },
      change: [
        {
          field: "Roles",
          before: target.roles.map((r) => ROLES[r].label).join(", ") || "none",
          after: [...target.roles, role].map((r) => ROLES[r].label).join(", "),
        },
      ],
      ref: { principalId: target.id, role },
    });
  });
}

/** Executes a class A protective action or a routine change directly. */
function executeDirect(
  row: number,
  title: string,
  target: string,
  reason: string,
  effect: (s: PreviewState) => string,
  before?: string,
  after?: string,
): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const d = decideInitiate(actor, row);
    if (!d.ok) return denied(s, actor, title, row, d.code, d.message, target);
    const result = effect(s);
    const auditId = audit(s, {
      actor,
      action: title,
      row,
      cls: matrixRow(row).cls,
      outcome: "executed",
      code: "allowed",
      reason,
      target,
      before,
      after,
    });
    return { ok: true, code: "allowed", message: `Executed (simulated). ${result}`, auditId };
  });
}

export function suspendOrganization(orgId: string, reason: string): Outcome {
  const org = load().orgs.find((o) => o.id === orgId);
  return executeDirect(
    3,
    `Suspended organization ${org?.name ?? orgId}`,
    org?.name ?? orgId,
    reason,
    (s) => {
      const o = s.orgs.find((x) => x.id === orgId);
      if (o) {
        o.status = "suspended";
        o.suspension = { at: now(), by: actorOf(s).id, reason };
      }
      return "The tenant is notified and no data is destroyed (3C-F19). A review item is created.";
    },
    "status: active",
    "status: suspended",
  );
}

export function proposeReinstate(orgId: string, reason: string): Outcome {
  const org = load().orgs.find((o) => o.id === orgId);
  return propose({
    kind: "org_reinstate",
    row: 4,
    title: `Reinstate ${org?.name ?? orgId}`,
    summary: "Reversing a protective action for cause is class B.",
    reason,
    target: { kind: "organization", id: orgId, label: org?.name ?? orgId },
    change: [{ field: "Status", before: "suspended", after: "active" }],
    ref: { orgId },
  });
}

/* Configuration --------------------------------------------------------------------------- */

export function proposeConfigChange(
  key: string,
  value: string,
  reason: string,
  baseRev: number | null,
): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const entry = s.config.find((c) => c.key === key);
    if (!entry) return { ok: false, code: "invalid_value", message: "Unknown key." };
    const title = `Change ${key}`;
    if (entry.type === "secret")
      return denied(
        s,
        actor,
        title,
        52,
        "secret_never_readable",
        CODE_TEXT.secret_never_readable,
        key,
      );
    if (entry.type === "version_ref")
      return denied(
        s,
        actor,
        title,
        entry.row,
        "governed_activation_only",
        "Activate a reviewed version from AI operations instead of editing this value.",
        key,
      );
    if (entry.lock)
      return denied(
        s,
        actor,
        title,
        entry.row,
        entry.openDecision ? "owner_decision_pending" : "protected_control",
        entry.lock,
        key,
      );
    const current = activeRevision(entry);
    if ((current?.rev ?? null) !== baseRev) {
      return denied(
        s,
        actor,
        title,
        entry.row,
        "stale_revision",
        `Revision ${current?.rev ?? "none"} became active while you were editing revision ${baseRev ?? "none"}. Review the new value and try again.`,
        key,
      );
    }
    const invalid = validateValue(entry, value);
    if (invalid) return denied(s, actor, title, entry.row, "invalid_value", invalid, key);
    const from = effectiveValue(entry);
    const row = governingRow(entry, from, value);
    if (row === null)
      return denied(
        s,
        actor,
        title,
        null,
        "not_in_matrix",
        "No matrix row governs this key yet (OD-33). It stays read-only in the console.",
        key,
      );
    const d = decideInitiate(actor, row);
    if (!d.ok) return denied(s, actor, title, row, d.code, d.message, key);
    const rev = entry.revisions.reduce((m, r) => Math.max(m, r.rev), 0) + 1;
    const cls = matrixRow(row).cls;
    if (cls === "A" || cls === "routine") {
      for (const r of entry.revisions) if (r.state === "active") r.state = "superseded";
      entry.revisions.push({ rev, value, at: now(), actorId: actor.id, reason, state: "active" });
      entry.source = "platform";
      const auditId = audit(s, {
        actor,
        action: `Changed ${key}`,
        row,
        cls,
        outcome: "executed",
        code: "allowed",
        reason,
        target: key,
        before: String(from),
        after: value,
      });
      return {
        ok: true,
        code: "allowed",
        message: `${cls === "A" ? "Class A protective change" : "Routine change"} activated as revision ${rev} (simulated).`,
        auditId,
      };
    }
    entry.revisions.push({ rev, value, at: now(), actorId: actor.id, reason, state: "proposed" });
    const out = createProposal(s, actor, {
      kind: "config_change",
      row,
      title: `Change ${key} to ${value}`,
      summary: `Revision ${rev}. Change effect: ${entry.changeEffect.replace("_", " ")}.`,
      reason,
      target: { kind: "config", id: key, label: key },
      change: [{ field: key, before: String(from), after: value }],
      ref: { key, rev: String(rev) },
    });
    if (!out.ok && out.code === "independent_approver_unavailable") {
      const r = entry.revisions.find((x) => x.rev === rev);
      if (r) r.state = "rejected";
    }
    return out;
  });
}

export function proposeConfigRollback(key: string, toRev: number, reason: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const entry = s.config.find((c) => c.key === key);
    const target = entry?.revisions.find((r) => r.rev === toRev);
    if (!entry || !target)
      return { ok: false, code: "invalid_value", message: "Revision not found." };
    const title = `Roll back ${key} to revision ${toRev}`;
    if (entry.lock || entry.type === "secret" || entry.type === "version_ref")
      return denied(
        s,
        actor,
        title,
        entry.row,
        "governed_activation_only",
        "This key is not rolled back from the configuration page.",
        key,
      );
    const from = effectiveValue(entry);
    const row = governingRow(entry, from, String(target.value));
    if (row === null)
      return denied(
        s,
        actor,
        title,
        null,
        "not_in_matrix",
        "No matrix row governs this key yet (OD-33).",
        key,
      );
    const d = decideInitiate(actor, row);
    if (!d.ok) return denied(s, actor, title, row, d.code, d.message, key);
    const rev = entry.revisions.reduce((m, r) => Math.max(m, r.rev), 0) + 1;
    const cls = matrixRow(row).cls;
    if (cls === "A" || cls === "routine") {
      for (const r of entry.revisions) if (r.state === "active") r.state = "superseded";
      entry.revisions.push({
        rev,
        value: target.value,
        at: now(),
        actorId: actor.id,
        reason,
        state: "active",
        rollbackOf: toRev,
      });
      const auditId = audit(s, {
        actor,
        action: `Rolled back ${key} to revision ${toRev}`,
        row,
        cls,
        outcome: "executed",
        code: "allowed",
        reason,
        target: key,
        before: String(from),
        after: String(target.value),
      });
      return {
        ok: true,
        code: "allowed",
        message: `Rolled back as new revision ${rev} (simulated). Earlier revisions are preserved.`,
        auditId,
      };
    }
    entry.revisions.push({
      rev,
      value: target.value,
      at: now(),
      actorId: actor.id,
      reason,
      state: "proposed",
      rollbackOf: toRev,
    });
    return createProposal(s, actor, {
      kind: "config_rollback",
      row,
      title,
      summary: `Restores the value of revision ${toRev} as new revision ${rev}. History is never rewritten.`,
      reason,
      target: { kind: "config", id: key, label: key },
      change: [{ field: key, before: String(from), after: String(target.value) }],
      ref: { key, rev: String(rev) },
    });
  });
}

/* Infrastructure -------------------------------------------------------------------------- */

export function cordonPool(poolId: string, reason: string): Outcome {
  return executeDirect(
    17,
    `Cordoned ${poolId}`,
    poolId,
    reason,
    (s) => {
      const p = s.pools.find((x) => x.id === poolId);
      if (p) p.cordoned = true;
      return "No new work is scheduled on the pool.";
    },
    "cordoned: false",
    "cordoned: true",
  );
}

export function uncordonPool(poolId: string, reason: string): Outcome {
  return executeDirect(
    18,
    `Removed cordon from ${poolId}`,
    poolId,
    reason,
    (s) => {
      const p = s.pools.find((x) => x.id === poolId);
      if (p) p.cordoned = false;
      return "Restoring the approved state is routine.";
    },
    "cordoned: true",
    "cordoned: false",
  );
}

export function requestMaintenance(scope: string, reason: string, incidentId?: string): Outcome {
  return executeDirect(45, `Maintenance mode on for ${scope}`, scope, reason, (s) => {
    const id = `MNT-${String(
      nextNumber(
        s.maintenance.map((m) => m.id),
        "MNT-",
      ),
    ).padStart(4, "0")}`;
    s.maintenance.push({
      id,
      scope,
      state: "active",
      requestedBy: actorOf(s).id,
      at: now(),
      reason,
      incidentId,
    });
    const inc = incidentId ? s.incidents.find((i) => i.id === incidentId) : undefined;
    if (inc)
      inc.timeline.push({
        at: now(),
        actorId: actorOf(s).id,
        kind: "action",
        text: `Maintenance mode on for ${scope} (${id}).`,
      });
    return `${id} is active. Turning it off later is routine (row 46).`;
  });
}

export function endMaintenance(id: string): Outcome {
  return executeDirect(46, `Maintenance mode off (${id})`, id, "Maintenance complete.", (s) => {
    const m = s.maintenance.find((x) => x.id === id);
    if (m) m.state = "ended";
    const inc = m?.incidentId ? s.incidents.find((i) => i.id === m.incidentId) : undefined;
    if (inc)
      inc.timeline.push({
        at: now(),
        actorId: actorOf(s).id,
        kind: "status",
        text: `Maintenance ${id} ended.`,
      });
    return "Normal scheduling resumes.";
  });
}

export function addIncidentNote(incidentId: string, text: string): Outcome {
  return executeDirect(46, `Incident note on ${incidentId}`, incidentId, text, (s) => {
    const inc = s.incidents.find((i) => i.id === incidentId);
    if (inc) inc.timeline.push({ at: now(), actorId: actorOf(s).id, kind: "note", text });
    return "Note added to the timeline.";
  });
}

export function setIncidentState(incidentId: string, next: "mitigated" | "resolved"): Outcome {
  return executeDirect(
    46,
    `Incident ${incidentId} marked ${next}`,
    incidentId,
    `Status changed to ${next}.`,
    (s) => {
      const inc = s.incidents.find((i) => i.id === incidentId);
      if (inc) {
        inc.state = next;
        inc.timeline.push({
          at: now(),
          actorId: actorOf(s).id,
          kind: "status",
          text: `Marked ${next}.`,
        });
      }
      return `Incident is ${next}.`;
    },
  );
}

/* Security -------------------------------------------------------------------------------- */

export function acknowledgeSecurityEvent(id: string): Outcome {
  return executeDirect(38, `Acknowledged security event ${id}`, id, "Triage started.", (s) => {
    const e = s.securityEvents.find((x) => x.id === id);
    if (e) e.state = "acknowledged";
    return "Event acknowledged.";
  });
}

/* Finance --------------------------------------------------------------------------------- */

export function proposeAdjustment(
  orgId: string,
  kind: "credit" | "refund",
  amount: string,
  reason: string,
): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const org = s.orgs.find((o) => o.id === orgId);
    const title = `${kind === "credit" ? "Credit" : "Refund"} ${amount} XTS to ${org?.name ?? orgId}`;
    const d = decideInitiate(actor, 33);
    if (!d.ok) return denied(s, actor, title, 33, d.code, d.message, org?.name ?? orgId);
    const id = `ADJ-${String(
      nextNumber(
        s.adjustments.map((a) => a.id),
        "ADJ-",
      ),
    ).padStart(4, "0")}`;
    const out = createProposal(s, actor, {
      kind: "finance_adjustment",
      row: 33,
      title,
      summary:
        "Thresholds are open (OD-21), so every adjustment is at least class B. Synthetic amounts in XTS.",
      reason,
      target: { kind: "adjustment", id, label: `${id} · ${org?.name ?? orgId}` },
      change: [{ field: "Adjustment", before: "none", after: `${kind} ${amount} XTS` }],
      ref: { adjustmentId: id },
    });
    s.adjustments.push({
      id,
      org: orgId,
      kind,
      amount,
      state: "proposed",
      approvalId: out.approvalId,
      reconciled: false,
    });
    return out;
  });
}

export function reconcileAdjustment(id: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const adj = s.adjustments.find((a) => a.id === id);
    const title = `Reconciled ${id}`;
    if (!adj) return { ok: false, code: "invalid_value", message: "Adjustment not found." };
    if (!actor.roles.includes("finance_admin"))
      return denied(
        s,
        actor,
        title,
        31,
        "role_not_permitted",
        "Reconciliation is the Finance Administrator's (role catalogue section 3).",
        id,
      );
    if (adj.state !== "posted" && adj.state !== "rejected")
      return denied(
        s,
        actor,
        title,
        33,
        "invalid_value",
        `Only a posted or rejected adjustment can be reconciled; ${id} is ${adj.state}.`,
        id,
      );
    adj.reconciled = true;
    const auditId = audit(s, {
      actor,
      action: title,
      row: null,
      cls: "routine",
      outcome: "executed",
      code: "allowed",
      target: id,
      after: `ledger matches approval ${adj.approvalId ?? "—"}`,
    });
    return {
      ok: true,
      code: "allowed",
      message: `${id} reconciled against its approval record (simulated).`,
      auditId,
    };
  });
}

/* AI operations --------------------------------------------------------------------------- */

export function reviewEvaluation(id: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const ev = s.evaluations.find((e) => e.id === id);
    if (!ev) return { ok: false, code: "invalid_value", message: "Evaluation not found." };
    if (!actor.roles.includes("ai_ops_admin"))
      return denied(
        s,
        actor,
        `Review evaluation ${id}`,
        11,
        "role_not_permitted",
        "Evaluation review is the AI Operations Administrator's.",
        id,
      );
    ev.reviewedBy = actor.id;
    const auditId = audit(s, {
      actor,
      action: `Reviewed evaluation ${id}`,
      row: null,
      cls: "routine",
      outcome: "executed",
      code: "allowed",
      target: ev.subject,
    });
    return {
      ok: true,
      code: "allowed",
      message: "Evaluation marked reviewed. A staged activation can now be proposed.",
      auditId,
    };
  });
}

export function proposeRolloutStep(
  rolloutId: string,
  step: "stage" | "activate" | "rollback",
  reason: string,
): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const ro = s.rollouts.find((r) => r.id === rolloutId);
    if (!ro) return { ok: false, code: "invalid_value", message: "Rollout not found." };
    const ev = s.evaluations.find((e) => e.id === ro.evaluationId);
    const title =
      step === "stage"
        ? `Stage ${ro.subject} ${ro.to}`
        : step === "activate"
          ? `Activate ${ro.subject} ${ro.to}`
          : `Roll back ${ro.subject} to ${ro.from}`;
    const d = decideInitiate(actor, 11);
    if (!d.ok) return denied(s, actor, title, 11, d.code, d.message, ro.id);
    const expected = { stage: "draft", activate: "staged", rollback: "active" } as const;
    if (ro.stage !== expected[step])
      return denied(
        s,
        actor,
        title,
        11,
        "invalid_value",
        `The rollout is ${ro.stage.replace(/_/g, " ")}; ${step} is not the next step.`,
        ro.id,
      );
    if (step === "stage" && !ev?.reviewedBy)
      return denied(
        s,
        actor,
        title,
        11,
        "invalid_value",
        `Evaluation ${ro.evaluationId} must be reviewed before staging.`,
        ro.id,
      );
    ro.stage =
      step === "stage"
        ? "awaiting_stage"
        : step === "activate"
          ? "awaiting_activation"
          : "awaiting_rollback";
    ro.history.push({ at: now(), actorId: actor.id, text: `${title}: proposed.` });
    return createProposal(s, actor, {
      kind:
        step === "stage"
          ? "rollout_stage"
          : step === "activate"
            ? "rollout_activate"
            : "rollout_rollback",
      row: 11,
      title,
      summary: `Governed activation of a reviewed version (evaluation ${ro.evaluationId}). Nothing is edited in place.`,
      reason,
      target: { kind: "rollout", id: ro.id, label: `${ro.id} · ${ro.subject}` },
      change: [
        {
          field: "Routing profile",
          before: step === "rollback" ? ro.to : ro.from,
          after: step === "rollback" ? ro.from : `${ro.to}${step === "stage" ? " (staged)" : ""}`,
        },
      ],
      ref: { rolloutId: ro.id },
    });
  });
}

export function disableModel(modelId: string, reason: string): Outcome {
  return executeDirect(
    12,
    `Disabled model ${modelId} (emergency)`,
    modelId,
    reason,
    (s) => {
      const m = s.models.find((x) => x.id === modelId);
      if (m) m.state = "disabled";
      return "Re-enabling it after a disable for cause is class B (row 13).";
    },
    "state: active",
    "state: disabled",
  );
}

/** Row 14: rotation never shows or accepts a secret value; the secret broker issues the new version (3C, 6A). */
export function rotateProviderCredential(key: string, reason: string): Outcome {
  return executeDirect(
    14,
    `Rotated provider credential ${key}`,
    key,
    reason,
    (s) => {
      const entry = s.config.find((c) => c.key === key);
      if (entry) {
        const rev = Math.max(0, ...entry.revisions.map((r) => r.rev)) + 1;
        for (const r of entry.revisions) if (r.state === "active") r.state = "superseded";
        entry.revisions.push({
          rev,
          value: `secret-ref://provider-alpha (rotated ${now().slice(0, 10)})`,
          state: "active",
          actorId: actorOf(s).id,
          at: now(),
          reason,
        });
      }
      return "A new secret version is active. No value was shown or entered.";
    },
    "secret version n",
    "secret version n+1",
  );
}

/* Releases -------------------------------------------------------------------------------- */

export function revokeRelease(releaseId: string, reason: string): Outcome {
  return executeDirect(
    41,
    `Revoked release ${releaseId}`,
    releaseId,
    reason,
    (s) => {
      const r = s.releases.find((x) => x.id === releaseId);
      if (r) {
        r.state = "revoked";
        r.rollout = "revoked";
      }
      return "Clients would refuse the revoked version once the update service exists (14D).";
    },
    "state: current",
    "state: revoked",
  );
}

/* Support and delegated access ------------------------------------------------------------ */

export function requestConsent(ticketId: string, purpose: string, scope: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const t = s.tickets.find((x) => x.id === ticketId);
    const title = `Requested consent for ${ticketId}`;
    if (!t) return { ok: false, code: "invalid_value", message: "Ticket not found." };
    const d = decideInitiate(actor, 27);
    if (!d.ok) return denied(s, actor, title, 27, d.code, d.message, ticketId);
    if (s.consents.some((c) => c.ticketId === ticketId && c.state === "pending"))
      return denied(
        s,
        actor,
        title,
        27,
        "invalid_value",
        "A consent request for this ticket is already pending.",
        ticketId,
      );
    const id = `CNS-${String(
      nextNumber(
        s.consents.map((c) => c.id),
        "CNS-",
      ),
    ).padStart(4, "0")}`;
    s.consents.push({
      id,
      ticketId,
      orgId: t.orgId,
      purpose,
      scope,
      requestedBy: actor.id,
      requestedAt: now(),
      state: "pending",
      expiryNote: "Expiry is chosen by the tenant when it grants",
    });
    const auditId = audit(s, {
      actor,
      action: title,
      row: 27,
      cls: "consent",
      outcome: "proposed",
      code: "allowed",
      reason: purpose,
      target: `${ticketId} · ${scope}`,
    });
    return {
      ok: true,
      code: "allowed",
      message: `Consent request ${id} sent to the tenant (simulated). Access stays unavailable until an authorized tenant user grants it.`,
      auditId,
    };
  });
}

/** Simulates the tenant side, which the console never controls in a real deployment. */
export function simulateTenantDecision(
  consentId: string,
  decision: "granted" | "denied" | "expired" | "revoked",
): Outcome {
  return mutate((s) => {
    const c = s.consents.find((x) => x.id === consentId);
    if (!c) return { ok: false, code: "invalid_value", message: "Consent request not found." };
    c.state = decision;
    c.decidedAt = now();
    c.decidedBy = "tenant user (synthetic)";
    const actor = actorOf(s);
    const auditId = audit(s, {
      actor,
      action: `Tenant ${decision} consent ${consentId} (simulated tenant action)`,
      row: 27,
      cls: "consent",
      outcome: decision === "granted" ? "allowed" : "denied",
      code:
        decision === "granted"
          ? "allowed"
          : decision === "denied"
            ? "consent_denied"
            : "consent_expired",
      target: c.scope,
    });
    return {
      ok: true,
      code: "allowed",
      message: `Simulated tenant decision: ${decision}.`,
      auditId,
    };
  });
}

export function attemptContentView(ticketId: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const live = s.consents.find((c) => c.ticketId === ticketId && c.state === "granted");
    const latest = [...s.consents].reverse().find((c) => c.ticketId === ticketId);
    const title = `View delegated content for ${ticketId}`;
    const d = decideInitiate(actor, 27);
    if (!d.ok) return denied(s, actor, title, 27, d.code, d.message, ticketId);
    if (!live) {
      const code: DecisionCode =
        latest?.state === "expired"
          ? "consent_expired"
          : latest?.state === "denied"
            ? "consent_denied"
            : "consent_missing";
      return denied(
        s,
        actor,
        title,
        27,
        code,
        `${CODE_TEXT[code]}. The tenant-data path refuses every request without a live grant in scope.`,
        ticketId,
      );
    }
    const auditId = audit(s, {
      actor,
      action: title,
      row: 27,
      cls: "consent",
      outcome: "viewed",
      code: "allowed",
      target: live.scope,
    });
    return {
      ok: true,
      code: "allowed",
      message:
        "A live grant exists. Content is served by the tenant-data path, never by this console; the console has no content viewer. The read is recorded in both audit trails.",
      auditId,
    };
  });
}

export function routeRequestedAction(ticketId: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const t = s.tickets.find((x) => x.id === ticketId);
    if (!t?.requestedAction)
      return { ok: false, code: "invalid_value", message: "No requested action." };
    const row = t.requestedAction.row;
    const d = decideInitiate(actor, row);
    // Support holds P on row 5: it proposes; Super or Security executes the class A action.
    if (!d.ok && actor.roles.includes("support_agent")) {
      t.requestedAction.state = "routed";
      const auditId = audit(s, {
        actor,
        action: `Routed customer request: ${t.requestedAction.label}`,
        row,
        cls: matrixRow(row).cls,
        outcome: "proposed",
        code: "allowed",
        target: ticketId,
      });
      return {
        ok: true,
        code: "allowed",
        message:
          "Routed to a Super or Security Administrator, who can execute this class A action.",
        auditId,
      };
    }
    if (!d.ok) return denied(s, actor, t.requestedAction.label, row, d.code, d.message, ticketId);
    t.requestedAction.state = "done";
    const auditId = audit(s, {
      actor,
      action: t.requestedAction.label,
      row,
      cls: matrixRow(row).cls,
      outcome: "executed",
      code: "allowed",
      target: ticketId,
    });
    return {
      ok: true,
      code: "allowed",
      message: "Executed (simulated): user disabled and sessions revoked.",
      auditId,
    };
  });
}

export function setTicketState(ticketId: string, next: "open" | "resolved"): Outcome {
  return executeDirect(47, `Ticket ${ticketId} ${next}`, ticketId, `Ticket ${next}.`, (s) => {
    const t = s.tickets.find((x) => x.id === ticketId);
    if (t) {
      t.state = next;
      t.assigneeId = actorOf(s).id;
    }
    return `Ticket is ${next}.`;
  });
}

/* Break-glass ----------------------------------------------------------------------------- */

export function proposeBreakGlass(orgId: string, scope: string, reason: string): Outcome {
  return mutate((s) => {
    const actor = actorOf(s);
    const org = s.orgs.find((o) => o.id === orgId);
    const title = `Break-glass access to ${org?.name ?? orgId}`;
    const d = decideInitiate(actor, 28);
    if (!d.ok) return denied(s, actor, title, 28, d.code, d.message, org?.name ?? orgId);
    const out = createProposal(s, actor, {
      kind: "break_glass",
      row: 28,
      title,
      summary:
        "Narrowly scoped, independently approved, time-limited without renewal; the customer is notified unless a documented legal delay applies.",
      reason,
      target: { kind: "break_glass", id: orgId, label: org?.name ?? orgId },
      change: [
        { field: "Scope", before: "no access", after: scope },
        { field: "Maximum duration", before: "—", after: "owner decision OD-19 (no value)" },
      ],
      ref: { orgId },
    });
    if (out.approvalId) {
      const id = `BG-${String(
        nextNumber(
          s.breakGlass.map((b) => b.id),
          "BG-",
        ),
      ).padStart(3, "0")}`;
      s.breakGlass.push({
        id,
        orgId,
        scope,
        reason,
        requestedBy: actor.id,
        requestedAt: now(),
        approvalId: out.approvalId,
        state: out.ok ? "awaiting_approval" : "refused",
      });
    }
    return out;
  });
}

export type { ConfigEntry };
