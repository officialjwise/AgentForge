"use client";

import {
  CircleSlash,
  CloudOff,
  FlaskConical,
  Lock,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Alert, Badge, EmptyState, Skeleton } from "@agentforge/ui/react";
import { Popover } from "../shell/Popover";
import { CLASS_LABEL } from "@/domain/matrix";
import { panel, type PanelId } from "@/domain/panels";
import { CODE_TEXT } from "@/domain/decide";
import type { Outcome } from "@/preview/runtime";
import { FIXTURE_SNAPSHOT } from "@/preview/runtime";
import { formatUtc } from "@/lib/format";
import { messages } from "@/messages/en";

export function ClassChip({ cls }: { cls: string }) {
  const short = cls === "B or C²" ? "B/C" : cls === "D to read" ? "D" : cls;
  const key = short.length === 1 ? short : short === "B/C" ? "B" : undefined;
  return (
    <span className="class-chip" data-cls={key} title={CLASS_LABEL[cls] ?? cls}>
      {short === "routine" || short === "read" || short === "consent" || short === "ceremony"
        ? short
        : `Class ${short}`}
      <span className="af-sr-only"> {CLASS_LABEL[cls] ?? cls}</span>
    </span>
  );
}

export function RowRef({ row }: { row: number | null }) {
  if (row === null) return <span className="subtle">matrix row: none</span>;
  return <span className="mono subtle">row {row}</span>;
}

/** Page header: compact title, optional one-line lede, the data-source chip and contextual actions. */
export function PageHeader({
  panelId,
  title,
  lede,
  actions,
  eyebrow,
}: {
  panelId: PanelId;
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        <div className="page-title-row">
          <h1 className="page-title">{title}</h1>
          <SourceChip panelId={panelId} />
          {eyebrow}
        </div>
        {lede ? <p className="page-lede">{lede}</p> : null}
      </div>
      {actions ? <div className="actions page-actions">{actions}</div> : null}
    </header>
  );
}

/**
 * Labels the page's data as synthetic and discloses where real data will come from: the owning
 * service, its phase, the matrix rows behind the page and the test that covers it.
 */
export function SourceChip({ panelId }: { panelId: PanelId }) {
  const p = panel(panelId);
  return (
    <Popover
      label={`Synthetic preview data: source details for ${p.label}`}
      panelLabel="Data source"
      triggerClassName="source-chip"
      align="left"
      trigger={
        <>
          <FlaskConical size={12} aria-hidden="true" /> Synthetic preview
        </>
      }
    >
      {() => (
        <div className="source-panel">
          <p className="popover-title">Data source</p>
          <dl className="kv kv-tight">
            <dt>Data</dt>
            <dd>Synthetic fixtures in this browser</dd>
            <dt>Service</dt>
            <dd>{p.service}</dd>
            <dt>Owning phase</dt>
            <dd className="mono">{p.owningPhase}</dd>
            <dt>Status</dt>
            <dd>Not built: the integrated build shows this page as unavailable</dd>
            <dt>Matrix rows</dt>
            <dd className="mono">{p.rows.join(", ")}</dd>
            <dt>Covered by</dt>
            <dd className="mono">{p.test}</dd>
          </dl>
        </div>
      )}
    </Popover>
  );
}

/** A small tag for a panel whose figures are synthetic. */
export function SyntheticTag() {
  return (
    <span className="synthetic-tag">
      <FlaskConical size={11} aria-hidden="true" /> Synthetic
    </span>
  );
}

/** Freshness line for a fixture panel: the snapshot time, labelled as synthetic. */
export function Freshness({ window }: { window?: string }) {
  return (
    <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
      Synthetic snapshot {formatUtc(FIXTURE_SNAPSHOT)}
      {window ? ` · window: ${window}` : ""} · not a measurement
    </p>
  );
}

/** One-line notice for pages whose owning service belongs to a later phase. */
export function ServiceNotice({ panelId, children }: { panelId: PanelId; children?: ReactNode }) {
  const p = panel(panelId);
  return (
    <p className="notice-line" role="note">
      <FlaskConical size={14} aria-hidden="true" />
      <span>
        <strong>Synthetic preview data.</strong> {p.service} ({p.owningPhase}) is not built: no
        value here is measured and no action reaches a system.{children ? <> {children}</> : null}
      </span>
    </p>
  );
}

export type DataState = "populated" | "loading" | "empty" | "error" | "stale" | "unavailable";
const STATES: DataState[] = ["populated", "loading", "empty", "error", "stale", "unavailable"];

export function useDataState(): DataState {
  const v = useSearchParams().get("state");
  return STATES.includes(v as DataState) ? (v as DataState) : "populated";
}

/**
 * Renders the non-populated states of a fixture panel. `zero` lets a panel show that zero is a real
 * value distinct from empty, unknown and unavailable.
 */
export function StateGate({
  label,
  emptyTitle,
  emptyBody,
  children,
}: {
  label: string;
  emptyTitle: string;
  emptyBody: string;
  children: ReactNode;
}) {
  const state = useDataState();
  if (state === "loading") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={`Loading ${label}`}
        className="stack"
        style={{ padding: "var(--af-panel-padding)", gap: "0.75rem" }}
      >
        <Skeleton width="40%" height={14} />
        <Skeleton width="92%" height={12} />
        <Skeleton width="86%" height={12} />
        <Skeleton width="70%" height={12} />
      </div>
    );
  }
  if (state === "empty")
    return (
      <EmptyState icon={<CircleSlash size={20} />} title={emptyTitle} headingLevel={3}>
        {emptyBody}
      </EmptyState>
    );
  if (state === "error") {
    return (
      <div style={{ padding: "var(--af-panel-padding)" }}>
        <Alert
          tone="danger"
          title={`Could not load ${label}`}
          actions={
            <Link href="?" className="af-btn" data-variant="secondary" data-size="sm">
              <RefreshCw size={14} aria-hidden="true" /> Retry
            </Link>
          }
        >
          Simulated error <span className="mono">ADMIN_UPSTREAM_UNAVAILABLE</span> with correlation
          ID <span className="mono">cor-0e41a9</span>. Nothing is retried automatically.
        </Alert>
      </div>
    );
  }
  if (state === "unavailable") {
    return (
      <EmptyState
        icon={<CloudOff size={20} />}
        title={`${label}: not yet available`}
        headingLevel={3}
      >
        The operator port for this panel is not merged. The integrated console shows this state,
        with no data, until it is.
      </EmptyState>
    );
  }
  if (state === "stale") {
    return (
      <>
        <div style={{ padding: "var(--af-space-3) var(--af-panel-padding) 0" }}>
          <Alert tone="warning" title="Stale data">
            The last successful refresh was over an hour before the snapshot. Values may have
            changed; decisions need a fresh read.
          </Alert>
        </div>
        {children}
      </>
    );
  }
  return <>{children}</>;
}

/** Shows the result of a simulated action: allowed or refused, the typed code, and the audit record. */
export function OutcomeAlert({ outcome }: { outcome: Outcome | null }) {
  if (!outcome) return null;
  const tone = outcome.ok
    ? outcome.code === "single_operator_cooling_off"
      ? "warning"
      : "success"
    : "danger";
  return (
    <Alert
      tone={tone}
      title={
        outcome.ok
          ? outcome.code === "single_operator_cooling_off"
            ? "Held in cooling-off"
            : "Done (simulated)"
          : `Refused: ${CODE_TEXT[outcome.code] ?? outcome.code}`
      }
    >
      <p>{outcome.message}</p>
      <p className="subtle" style={{ marginTop: "0.375rem", fontSize: "var(--af-text-xs)" }}>
        {messages.preview.server} Code <span className="mono">{outcome.code}</span>
        {outcome.auditId ? (
          <>
            {" · "}
            <Link href={`/audit/${outcome.auditId}`}>Audit record {outcome.auditId}</Link>
          </>
        ) : null}
        {outcome.approvalId ? (
          <>
            {" · "}
            <Link href={`/approvals/${outcome.approvalId}`}>Approval {outcome.approvalId}</Link>
          </>
        ) : null}
      </p>
    </Alert>
  );
}

/** A small inline reason for an unavailable action, linked to the control by aria-describedby. */
export function UnavailableReason({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p
      id={id}
      className="subtle"
      style={{
        display: "flex",
        gap: "0.375rem",
        alignItems: "flex-start",
        fontSize: "var(--af-text-xs)",
        marginTop: "0.375rem",
      }}
    >
      <Lock size={13} aria-hidden="true" style={{ flex: "none", marginTop: 2 }} />
      <span>{children}</span>
    </p>
  );
}

export function Figure({
  label,
  value,
  unit,
  note,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  note?: string;
}) {
  return (
    <div className="figure">
      <p className="figure-label">{label}</p>
      <p className="figure-value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </p>
      {note ? <p className="figure-note">{note}</p> : null}
    </div>
  );
}

export function StateBadge({ state }: { state: string }) {
  const s = state.replace(/_/g, " ");
  const tone = [
    "executed",
    "approved",
    "active",
    "posted",
    "healthy",
    "verified",
    "granted",
    "resolved",
    "paid",
    "current",
    "ready",
    "allowed",
    "approved pin",
  ].includes(s)
    ? "success"
    : [
          "rejected",
          "refused no independent approver",
          "denied",
          "revoked",
          "suspended",
          "payment failed",
          "failed",
          "degraded",
          "drifted",
          "sev1",
          "high",
          "refused",
          "urgent",
        ].includes(s)
      ? "danger"
      : [
            "proposed",
            "pending",
            "cooling off",
            "investigating",
            "triage",
            "past due",
            "draining",
            "awaiting stage",
            "awaiting activation",
            "awaiting rollback",
            "in review",
            "waiting on customer",
            "medium",
            "sev2",
            "requested",
            "awaiting approval",
            "blocked: no maximum",
            "routed",
            "new",
          ].includes(s)
        ? "warning"
        : [
              "expired",
              "cancelled",
              "superseded",
              "ended",
              "void",
              "unknown",
              "not started",
              "closed",
              "draft",
              "rolled back",
              "low",
              "sev3",
            ].includes(s)
          ? "neutral"
          : "info";
  return <Badge tone={tone as "success" | "danger" | "warning" | "neutral" | "info"}>{s}</Badge>;
}

/** One figure in a KPI strip. With `href` the whole tile opens its detail. */
export function Kpi({
  label,
  value,
  unit,
  note,
  href,
  tone,
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  note?: string;
  href?: string;
  tone?: "danger" | "warning";
  icon?: LucideIcon;
}) {
  const body = (
    <>
      <span className="kpi-label">
        {Icon ? <Icon size={14} aria-hidden="true" /> : null}
        {label}
      </span>
      <span className="kpi-value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </span>
      {note ? (
        <span className="kpi-note" title={note}>
          {note}
        </span>
      ) : null}
    </>
  );
  return href ? (
    <Link href={href} className="kpi" role="listitem" data-tone={tone}>
      {body}
    </Link>
  ) : (
    <div className="kpi" role="listitem" data-tone={tone}>
      {body}
    </div>
  );
}

export function KpiStrip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kpis" role="list" aria-label={label}>
      {children}
    </div>
  );
}
