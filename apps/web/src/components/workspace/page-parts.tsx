"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Badge, type BadgeTone } from "@agentforge/ui/react";

/**
 * Page parts shared by the preview and the live app: the page header, status badges, detail lists,
 * link tabs, the toolbar, the result count and a list row. Moved here unchanged from
 * workspace/ui.tsx and screens/shared.tsx, which re-export them. Nothing here imports the preview.
 */

/** Page title block, with the page's actions beside it. */
export function PageHeader({
  title,
  lede,
  actions,
}: {
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="min-w-0" style={{ flex: "1 1 22rem" }}>
        <h1 className="page-title break-anywhere">{title}</h1>
        {lede ? <p className="page-lede">{lede}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export const STATUS_TONES: Record<string, BadgeTone> = {
  active: "success",
  "needs-attention": "warning",
  archived: "neutral",
  connected: "success",
  not_connected: "neutral",
  error: "danger",
  pending: "info",
  queued: "neutral",
  planning: "info",
  awaiting_approval: "warning",
  running: "info",
  verifying: "info",
  completed: "success",
  failed: "danger",
  cancelled: "neutral",
  needs_attention: "warning",
  open: "info",
  merged: "accent",
  closed: "neutral",
  draft: "neutral",
  awaiting: "warning",
  approved: "success",
  changes_requested: "danger",
  passed: "success",
  skipped: "neutral",
  healthy: "success",
  degraded: "warning",
  unknown: "neutral",
  stopped: "neutral",
  critical: "danger",
  high: "danger",
  medium: "warning",
  low: "info",
  triaged: "info",
  accepted_risk: "neutral",
  false_positive: "neutral",
  fixed: "success",
  succeeded: "success",
  in_progress: "info",
  rolled_back: "warning",
  paid: "success",
  void: "neutral",
  revoked: "neutral",
  expired: "neutral",
  accepted: "success",
  trialing: "info",
  past_due: "danger",
  ok: "success",
  near_limit: "warning",
  exceeded: "danger",
  not_included: "neutral",
  stale: "warning",
  unavailable: "neutral",
  zero: "info",
};

export function humanize(value: string): string {
  const text = value.replace(/[_-]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function Status({ value, label }: { value: string; label?: string }) {
  return <Badge tone={STATUS_TONES[value] ?? "neutral"}>{label ?? humanize(value)}</Badge>;
}

export function DetailList({ items }: { items: readonly { term: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="detail-list">
      {items.map((item, i) => (
        <div key={i}>
          <dt>{item.term}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Link tabs: each tab is a URL (?tab=), so refresh, back and forward keep the tab. */
export function QueryTabs({
  tabs,
  current,
  label,
}: {
  tabs: readonly { id: string; label: string; count?: number }[];
  current: string;
  label: string;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <nav aria-label={label} className="tabs">
      {tabs.map((t, i) => {
        const q = new URLSearchParams(search.toString());
        if (i === 0) q.delete("tab");
        else q.set("tab", t.id);
        const qs = q.toString();
        return (
          <Link
            key={t.id}
            href={`${pathname}${qs ? `?${qs}` : ""}`}
            aria-current={t.id === current ? "page" : undefined}
            scroll={false}
          >
            {t.label}
            {t.count !== undefined ? <span className="tab-count">{t.count}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** Search input + filter selects in one aligned row. */
export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="toolbar">{children}</div>;
}

export function ResultCount({
  shown,
  total,
  noun,
}: {
  shown: number;
  total: number;
  noun: string;
}) {
  return (
    <p className="text-xs muted" role="status" aria-live="polite" style={{ margin: "0 0 0.5rem" }}>
      {shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`}
    </p>
  );
}

/** One row of a list: a primary link and wrapping metadata, so nothing truncates mid-word on a phone. */
export function ListRow({
  href,
  title,
  meta,
  aside,
  children,
}: {
  href: string;
  title: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="list-row">
      <div className="min-w-0">
        <Link href={href} className="list-title">
          {title}
        </Link>
        {children ? <div className="list-body">{children}</div> : null}
        {meta ? <div className="meta-line">{meta}</div> : null}
      </div>
      {aside ? <div className="list-aside">{aside}</div> : null}
    </li>
  );
}
