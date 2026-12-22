"use client";

import { Lock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { Badge, Button, Dialog, EmptyState, type BadgeTone } from "@agentforge/ui/react";
import { formatDate, formatRelative } from "@/lib/format";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import type { EntryDef } from "@/preview/routes";

/** Page title block. Where the data will come from is in the preview panel's notes, not in customer copy. */
export function PageHeader({
  title,
  lede,
  actions,
}: {
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
  entry?: EntryDef | null;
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

export function Time({ iso, now }: { iso: string | null; now: string }) {
  if (!iso) return <span className="subtle">Unknown time</span>;
  return (
    <time dateTime={iso} title={formatDate(iso)}>
      {formatRelative(iso, now)}
    </time>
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

/** A tag that marks an action or a record as simulated. */
export function Sim({ children = "Simulated" }: { children?: ReactNode }) {
  return <span className="sim-tag">{children}</span>;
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

/** Link tabs between sibling routes (settings sections, billing pages). */
export function RouteTabs({
  tabs,
  label,
}: {
  tabs: readonly { href: string; label: string }[];
  label: string;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="tabs">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={pathname === t.href ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Permission denial: what was blocked, why, and where to go instead. Never shows the protected data. */
export function Denied({ what, need }: { what: string; need: string }) {
  const ctx = useOrgContext();
  return (
    <div className="stack" style={{ maxWidth: "44rem" }}>
      <EmptyState
        headingLevel={1}
        icon={<ShieldAlert size={22} />}
        title={`You don't have access to ${what}`}
        actions={
          <Link href={ctx.href("")} className="af-btn" data-variant="secondary">
            Go to home
          </Link>
        }
      >
        Your role in {ctx.org?.name ?? "this organization"} is{" "}
        <strong>{ROLE_LABELS[ctx.role]}</strong>. {need} Ask an owner or admin if you need access.
      </EmptyState>
      <p className="text-xs subtle" style={{ textAlign: "center" }}>
        In the product the server returns 403 with a stable error code and a correlation ID. This
        preview shows the screen only.
      </p>
    </div>
  );
}

/** Shown when an ID is not part of the current organization. It never confirms whether the ID exists elsewhere. */
export function NotInOrg({
  kind,
  back,
  backLabel,
}: {
  kind: string;
  back: string;
  backLabel: string;
}) {
  const ctx = useOrgContext();
  return (
    <EmptyState
      headingLevel={1}
      icon={<Lock size={22} />}
      title={`${kind} not found`}
      actions={
        <Link href={ctx.href(back)} className="af-btn" data-variant="secondary">
          {backLabel}
        </Link>
      }
    >
      There is no {kind.toLowerCase()} with this identifier in{" "}
      {ctx.org?.name ?? "this organization"}. It may have been removed, or it belongs to an
      organization you are not viewing.
    </EmptyState>
  );
}

/** A confirmation dialog that states impact before a consequential simulated action. */
export function ConfirmDialog({
  open,
  onClose,
  title,
  children,
  confirmLabel,
  onConfirm,
  danger,
  confirmDisabled,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  danger?: boolean;
  confirmDisabled?: boolean;
}) {
  const id = useId();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      titleId={id}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={confirmDisabled}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <h2 id={id} className="af-panel-title">
        {title}
      </h2>
      <div className="dialog-content">{children}</div>
    </Dialog>
  );
}

export function useConfirm() {
  const [open, setOpen] = useState(false);
  return { open, show: () => setOpen(true), hide: () => setOpen(false) };
}

/** Search input + filter selects in one aligned row. */
export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="toolbar">{children}</div>;
}

export function SearchBox({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="af-field" style={{ flex: "1 1 16rem", minWidth: 0 }}>
      <label htmlFor={id} className="af-label">
        {label}
      </label>
      <input
        id={id}
        type="search"
        className="af-input"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="af-field" style={{ flex: "0 1 12rem", minWidth: "9rem" }}>
      <label htmlFor={id} className="af-label">
        {label}
      </label>
      <select
        id={id}
        className="af-select"
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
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

export function NoResults({ onClear }: { onClear: () => void }) {
  return (
    <div className="no-results">
      <p>Nothing matches these filters.</p>
      <Button variant="secondary" size="sm" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}
