"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { Badge, EmptyState, Panel, PanelHeader } from "@agentforge/ui/react";
import { ROLES } from "@/domain/roles";
import type { AuditEntry } from "@/domain/types";
import { formatUtc } from "@/lib/format";
import { actionQueue, actorOf, auditScope, type PreviewState } from "@/preview/runtime";
import { ClassChip, StateBadge, StateGate } from "../ui/kit";

export function staffName(s: PreviewState, id: string | undefined): string {
  if (!id) return "—";
  return s.staff.find((p) => p.id === id)?.name ?? id;
}

export function orgName(s: PreviewState, id: string | null | undefined): string {
  if (!id) return "Platform";
  return s.orgs.find((o) => o.id === id)?.name ?? id;
}

/** The prioritized action queue for the selected persona: one list, most urgent first. */
export function QueuePanel({
  s,
  title = "Needs your attention",
  limit = 8,
}: {
  s: PreviewState;
  title?: string;
  limit?: number;
}) {
  const items = actionQueue(s);
  const shown = items.slice(0, limit);
  return (
    <Panel aria-labelledby="queue-title">
      <PanelHeader
        id="queue-title"
        title={title}
        description={`${items.length} item${items.length === 1 ? "" : "s"}, most urgent first: independent approvals, then second approvals, then reviews.`}
        actions={items.length > limit ? <Link href="/approvals">View all</Link> : undefined}
      />
      <StateGate
        label="the action queue"
        emptyTitle="Nothing needs you right now"
        emptyBody="No approval, consent request or incident is waiting on this persona."
      >
        {shown.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 size={20} />}
            title="Nothing needs you right now"
            headingLevel={3}
          >
            No approval, consent request or incident is waiting on this persona.
          </EmptyState>
        ) : (
          <ul className="row-list" aria-label="Action queue">
            {shown.map((i) => (
              <li key={i.id}>
                <Link href={i.href} className="row-link">
                  <span className="prio" data-tone={i.tone} aria-hidden="true" />
                  <span className="row-main">
                    <span className="row-title block">{i.title}</span>
                    <span className="row-sub block">{i.detail}</span>
                  </span>
                  <span className="mono subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                    {i.tag}
                  </span>
                  <span className="af-sr-only">Priority {i.priority}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </StateGate>
    </Panel>
  );
}

export function visibleAudit(s: PreviewState): AuditEntry[] {
  const scope = auditScope(s);
  const me = actorOf(s);
  return s.audit
    .filter((e) => scope === "all" || e.actorId === me.id)
    .sort((a, b) => b.seq - a.seq);
}

export function RecentAudit({
  s,
  limit = 6,
  title = "Recent audited changes",
  filter,
}: {
  s: PreviewState;
  limit?: number;
  title?: string;
  filter?: (e: AuditEntry) => boolean;
}) {
  const scope = auditScope(s);
  const entries = visibleAudit(s)
    .filter(filter ?? (() => true))
    .slice(0, limit);
  const headingId = `recent-audit-${useId().replace(/:/g, "")}`;
  return (
    <Panel aria-labelledby={headingId}>
      <PanelHeader
        id={headingId}
        title={title}
        description={
          scope === "all"
            ? "Every administration decision, allowed or denied."
            : "Your own records only (matrix row 49: own)."
        }
        actions={<Link href="/audit">Audit trail</Link>}
      />
      {entries.length === 0 ? (
        <EmptyState title="No records yet" headingLevel={3}>
          Actions you take appear here.
        </EmptyState>
      ) : (
        <ul className="row-list" aria-label={title}>
          {entries.map((e) => (
            <li key={e.id}>
              <Link href={`/audit/${e.id}`} className="row-link">
                <span className="row-main">
                  <span className="row-title block">{e.action}</span>
                  <span className="row-sub block">
                    {staffName(s, e.actorId)} · {e.target} · {formatUtc(e.at)}
                  </span>
                </span>
                <ClassChip cls={e.cls} />
                <StateBadge state={e.outcome} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function PersonaBadges({ s }: { s: PreviewState }) {
  const me = actorOf(s);
  return (
    <span className="chip-list">
      {me.roles.map((r) => (
        <Badge key={r} tone="accent">
          {ROLES[r].label}
        </Badge>
      ))}
    </span>
  );
}
