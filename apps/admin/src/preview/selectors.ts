import { CLASS_LABEL } from "@/domain/matrix";
import { decideApprove } from "@/domain/decide";
import { panelVisible, PANELS } from "@/domain/panels";
import type { Approval } from "@/domain/types";
import { actorOf, type PreviewState } from "./store";

/**
 * Derived views over the preview state: the prioritized action queue, notifications and the search
 * index. They respect the selected persona's role boundaries the way the real API is required to
 * (counts, search and exports follow role and data boundaries, design section 1).
 */

export interface QueueItem {
  id: string;
  priority: 1 | 2 | 3 | 4;
  title: string;
  detail: string;
  href: string;
  tag: string;
  tone: "danger" | "warning" | "accent" | "info" | "neutral";
}

const OPEN: Approval["state"][] = ["proposed", "cooling_off"];

export function actionQueue(s: PreviewState): QueueItem[] {
  const me = actorOf(s);
  const items: QueueItem[] = [];
  for (const a of s.approvals) {
    if (!OPEN.includes(a.state)) continue;
    if (a.proposerId !== me.id && a.state === "proposed" && decideApprove(me, a).ok) {
      items.push({
        id: `apr-${a.id}`,
        priority: a.cls === "C" ? 1 : 2,
        title: a.title,
        detail: `${CLASS_LABEL[a.cls]} · awaiting your decision`,
        href: `/approvals/${a.id}`,
        tag: a.id,
        tone: a.cls === "C" ? "danger" : "warning",
      });
    } else if (a.proposerId === me.id) {
      items.push({
        id: `own-${a.id}`,
        priority: 4,
        title: a.title,
        detail:
          a.state === "cooling_off"
            ? "Single-operator mode: held in cooling-off (OD-17)"
            : "Your proposal, awaiting another approver",
        href: `/approvals/${a.id}`,
        tag: a.id,
        tone: "neutral",
      });
    }
  }
  if (panelVisible(me.roles, "support")) {
    for (const c of s.consents)
      if (c.state === "pending" && c.requestedBy === me.id)
        items.push({
          id: `cns-${c.id}`,
          priority: 3,
          title: `Consent pending for ${c.ticketId}`,
          detail: c.scope,
          href: `/support?ticket=${c.ticketId}`,
          tag: c.id,
          tone: "info",
        });
    for (const t of s.tickets)
      if (t.state === "new")
        items.push({
          id: `tkt-${t.id}`,
          priority: t.priority === "urgent" ? 1 : 3,
          title: t.subject,
          detail: `${t.priority} priority · new ticket`,
          href: `/support?ticket=${t.id}`,
          tag: t.id,
          tone: t.priority === "urgent" ? "danger" : "info",
        });
  }
  if (me.roles.includes("infra_admin")) {
    for (const i of s.incidents)
      if (i.state !== "resolved")
        items.push({
          id: `inc-${i.id}`,
          priority: i.severity === "sev1" ? 1 : 2,
          title: i.title,
          detail: `${i.severity.toUpperCase()} · ${i.state}`,
          href: `/infrastructure/incidents/${i.id}`,
          tag: i.id,
          tone: "warning",
        });
  }
  if (me.roles.includes("security_admin")) {
    for (const e of s.securityEvents)
      if (e.state === "open")
        items.push({
          id: `sec-${e.id}`,
          priority: e.severity === "high" ? 1 : 3,
          title: e.summary,
          detail: `${e.rule} · ${e.severity}`,
          href: `/security/events/${e.id}`,
          tag: e.id,
          tone: e.severity === "high" ? "danger" : "info",
        });
  }
  if (me.roles.includes("finance_admin")) {
    for (const a of s.adjustments)
      if ((a.state === "posted" || a.state === "rejected") && !a.reconciled)
        items.push({
          id: `rec-${a.id}`,
          priority: 3,
          title: `Reconcile ${a.id}`,
          detail: `${a.kind} ${a.amount} XTS · ${a.state}`,
          href: `/finance#reconciliation`,
          tag: a.id,
          tone: "info",
        });
  }
  if (me.roles.includes("ai_ops_admin")) {
    for (const ev of s.evaluations)
      if (!ev.reviewedBy)
        items.push({
          id: `ev-${ev.id}`,
          priority: 3,
          title: `Review evaluation ${ev.id}`,
          detail: ev.subject,
          href: `/ai-operations#evaluations`,
          tag: ev.id,
          tone: "accent",
        });
  }
  return items.sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title));
}

export function notifications(s: PreviewState): (QueueItem & { read: boolean })[] {
  return actionQueue(s)
    .filter((i) => i.priority <= 3)
    .map((i) => ({ ...i, read: s.readNotifications.includes(i.id) }));
}

export interface SearchHit {
  id: string;
  kind:
    | "Page"
    | "Approval"
    | "Configuration"
    | "Staff"
    | "Organization"
    | "Audit"
    | "Ticket"
    | "Incident"
    | "Security event"
    | "Release";
  label: string;
  detail: string;
  href: string;
}

export function searchIndex(s: PreviewState): SearchHit[] {
  const me = actorOf(s);
  const can = (id: Parameters<typeof panelVisible>[1]) => panelVisible(me.roles, id);
  const hits: SearchHit[] = PANELS.filter((p) => can(p.id)).map((p) => ({
    id: `page-${p.id}`,
    kind: "Page",
    label: p.label,
    detail: p.service,
    href: p.href,
  }));
  if (can("approvals"))
    for (const a of s.approvals)
      hits.push({
        id: a.id,
        kind: "Approval",
        label: `${a.id} · ${a.title}`,
        detail: a.state.replace(/_/g, " "),
        href: `/approvals/${a.id}`,
      });
  if (can("configuration"))
    for (const c of s.config)
      hits.push({
        id: c.key,
        kind: "Configuration",
        label: c.key,
        detail: c.description,
        href: `/configuration/${encodeURIComponent(c.key)}`,
      });
  if (can("staff"))
    for (const p of s.staff)
      hits.push({
        id: p.id,
        kind: "Staff",
        label: p.name,
        detail: p.email,
        href: `/staff?focus=${p.id}`,
      });
  if (can("organizations"))
    for (const o of s.orgs)
      hits.push({
        id: o.id,
        kind: "Organization",
        label: o.name,
        detail: `${o.status} · ${o.plan}`,
        href: `/organizations?focus=${o.id}`,
      });
  if (can("support"))
    for (const t of s.tickets)
      hits.push({
        id: t.id,
        kind: "Ticket",
        label: `${t.id} · ${t.subject}`,
        detail: t.state.replace(/_/g, " "),
        href: `/support?ticket=${t.id}`,
      });
  if (can("infrastructure"))
    for (const i of s.incidents)
      hits.push({
        id: i.id,
        kind: "Incident",
        label: `${i.id} · ${i.title}`,
        detail: `${i.severity} · ${i.state}`,
        href: `/infrastructure/incidents/${i.id}`,
      });
  if (can("security"))
    for (const e of s.securityEvents)
      hits.push({
        id: e.id,
        kind: "Security event",
        label: `${e.id} · ${e.summary}`,
        detail: `${e.rule} · ${e.state}`,
        href: `/security/events/${e.id}`,
      });
  if (can("releases"))
    for (const r of s.releases)
      hits.push({
        id: r.id,
        kind: "Release",
        label: r.version,
        detail: `${r.channel} · ${r.state}`,
        href: `/releases?release=${encodeURIComponent(r.id)}`,
      });
  if (can("audit")) {
    const own = !me.roles.some(
      (r) => r === "platform_owner" || r === "security_admin" || r === "platform_auditor",
    );
    for (const e of s.audit)
      if (!own || e.actorId === me.id)
        hits.push({
          id: e.id,
          kind: "Audit",
          label: `${e.id} · ${e.action}`,
          detail: e.target,
          href: `/audit/${e.id}`,
        });
  }
  return hits;
}

export function search(s: PreviewState, query: string): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return searchIndex(s)
    .filter((h) => `${h.label} ${h.detail} ${h.kind}`.toLowerCase().includes(q))
    .slice(0, 20);
}

/** Whether the persona sees the whole audit trail or only their own records (matrix row 49). */
export function auditScope(s: PreviewState): "all" | "own" {
  const me = actorOf(s);
  return me.roles.some(
    (r) => r === "platform_owner" || r === "security_admin" || r === "platform_auditor",
  )
    ? "all"
    : "own";
}
