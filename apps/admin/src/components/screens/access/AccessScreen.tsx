"use client";

import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { EmptyState, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import type { BreakGlassRequest, ConsentRequest } from "@/domain/types";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { GuardedButton } from "../../ui/Guarded";
import { ClassChip, PageHeader, RowRef, ServiceNotice, StateBadge } from "../../ui/kit";
import { RecentAudit, orgName, staffName } from "../common";

const BG_SCOPES = [
  "One workspace: configuration metadata (read-only)",
  "One run: step outputs (read-only)",
  "One repository revision (read-only)",
];

const BG_RULES = [
  "Narrowly scoped to one resource, read-only",
  "Independently approved (class C); never self-approved",
  "Time-limited without automatic renewal",
  "The customer is notified unless a documented legal delay applies",
  "Never general database access, credentials, evidence changes or unscoped content",
];

export function AccessScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  if (!s) return null;
  const me = actorOf(s);
  const bg = decideInitiate(me, 28);
  const maxEntry = s.config.find((c) => c.key === "admin.breakGlass.maxDuration");
  const live = s.consents.filter((c) => c.state === "granted");
  const pending = s.consents.filter((c) => c.state === "pending");
  const ended = s.consents.filter((c) => ["denied", "expired", "revoked"].includes(c.state));

  const openBreakGlass = () =>
    dlg.open({
      title: "Request break-glass access",
      cls: "C",
      row: 28,
      destructive: true,
      summary: (
        <>
          Break-glass needs a genuinely independent approver and never falls back to self-approval.
          Its maximum duration is an owner decision (OD-19) with no value, so an approved request is
          not issued until the owner sets it.
        </>
      ),
      fields: [
        {
          name: "org",
          label: "Organization",
          type: "select",
          options: s.orgs.map((o) => ({ value: o.id, label: o.name })),
          initial: s.orgs[0]?.id,
        },
        {
          name: "scope",
          label: "Scope",
          type: "select",
          options: BG_SCOPES.map((v) => ({ value: v, label: v })),
          initial: BG_SCOPES[0],
        },
      ],
      reasonLabel: "Emergency justification (shown to the approver and the customer)",
      confirmLabel: "Submit for independent approval",
      run: (reason, v) =>
        actions.proposeBreakGlass(v.org ?? s.orgs[0]!.id, v.scope ?? BG_SCOPES[0]!, reason),
    });

  const consentCols: GridColumn<ConsentRequest>[] = [
    {
      id: "scope",
      header: "Scope",
      minWidth: "16rem",
      sort: (c) => c.scope,
      cell: (c) => (
        <span className="block">
          <span className="font-medium">{c.scope}</span>
          <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>
            {c.purpose}
          </span>
        </span>
      ),
    },
    {
      id: "id",
      header: "Request",
      sort: (c) => c.id,
      cell: (c) => <span className="mono">{c.id}</span>,
      nowrap: true,
    },
    {
      id: "ticket",
      header: "Ticket",
      cell: (c) => (
        <Link href={`/support?ticket=${c.ticketId}`} className="mono">
          {c.ticketId}
        </Link>
      ),
      nowrap: true,
    },
    {
      id: "org",
      header: "Organization",
      sort: (c) => orgName(s, c.orgId),
      cell: (c) => (
        <span className="truncate" title={orgName(s, c.orgId)} style={{ maxWidth: "13rem" }}>
          {orgName(s, c.orgId)}
        </span>
      ),
    },
    {
      id: "state",
      header: "State",
      sort: (c) => c.state,
      cell: (c) => <StateBadge state={c.state} />,
    },
    {
      id: "by",
      header: "Requested by",
      cell: (c) => staffName(s, c.requestedBy),
      nowrap: true,
      defaultHidden: true,
    },
    {
      id: "at",
      header: "Requested",
      sort: (c) => c.requestedAt,
      cell: (c) => <span className="mono subtle">{formatUtc(c.requestedAt)}</span>,
      nowrap: true,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        panelId="access"
        title="Delegated access"
        lede="No staff role has standing access to tenant content. Support reads only through a grant the tenant controls; break-glass is a governed exception."
        actions={
          <GuardedButton
            variant="danger"
            decision={bg}
            attempt={() => actions.attempt("Request break-glass access", 28, "tenant content")}
            onAllowed={openBreakGlass}
          >
            <ShieldAlert size={14} aria-hidden="true" /> Request break-glass
          </GuardedButton>
        }
      />
      <ServiceNotice panelId="access" />

      <div className="kpis" role="list" aria-label="Access summary">
        <div className="kpi" role="listitem">
          <span className="kpi-label">Live consent grants</span>
          <span className="kpi-value">{live.length}</span>
          <span className="kpi-note">0 is a value, not missing</span>
        </div>
        <div className="kpi" role="listitem">
          <span className="kpi-label">Awaiting the tenant</span>
          <span className="kpi-value">{pending.length}</span>
          <span className="kpi-note">the tenant decides</span>
        </div>
        <div className="kpi" role="listitem">
          <span className="kpi-label">Ended</span>
          <span className="kpi-value">{ended.length}</span>
          <span className="kpi-note">denied, expired or revoked</span>
        </div>
        <div
          className="kpi"
          role="listitem"
          data-tone={
            s.breakGlass.some((b) => b.state === "awaiting_approval") ? "warning" : undefined
          }
        >
          <span className="kpi-label">Break-glass requests</span>
          <span className="kpi-value">{s.breakGlass.length}</span>
          <span className="kpi-note">none can be issued while OD-19 is open</span>
        </div>
      </div>

      <Panel aria-labelledby="ac-c" className="panel-flush">
        <PanelHeader
          id="ac-c"
          title="Consent grants"
          description="Row 27: support uses a live grant; the auditor reads the record."
          actions={
            <span className="chip-list">
              <ClassChip cls="consent" />
              <RowRef row={27} />
            </span>
          }
        />
        <DataGrid
          caption="Consent grants"
          rows={[...s.consents].reverse()}
          columns={consentCols}
          rowKey={(c) => c.id}
          searchText={(c) => `${c.id} ${c.ticketId} ${c.scope} ${c.purpose} ${orgName(s, c.orgId)}`}
          searchPlaceholder="Search grants"
          filters={[
            {
              id: "state",
              label: "State",
              options: ["pending", "granted", "denied", "expired", "revoked"].map((v) => ({
                value: v,
                label: v,
              })),
              test: (c, v) => c.state === v,
            },
          ]}
          rowActions={(c) => [{ label: "Open ticket", href: `/support?ticket=${c.ticketId}` }]}
          stateLabel="consent grants"
          empty={{
            title: "No consent requests",
            body: "Support requests consent from a ticket when redacted diagnostics are not enough.",
          }}
        />
      </Panel>

      <div className="split" data-even="true">
        <Panel aria-labelledby="ac-bg" className="panel-flush">
          <PanelHeader
            id="ac-bg"
            title="Break-glass requests"
            description="Row 28: the Security Administrator proposes; an independent Security Administrator or the Platform Owner approves."
            actions={
              <span className="chip-list">
                <ClassChip cls="C" />
                <RowRef row={28} />
              </span>
            }
          />
          <BreakGlassList s={s} rows={s.breakGlass} />
        </Panel>
        <Panel aria-labelledby="ac-rules">
          <PanelHeader id="ac-rules" title="Break-glass rules" />
          <PanelBody>
            <ul className="rule-list">
              {BG_RULES.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <dl className="kv kv-tight" style={{ marginTop: "0.75rem" }}>
              <dt>Maximum duration</dt>
              <dd>
                {maxEntry ? (
                  <Link href={`/configuration/${encodeURIComponent(maxEntry.key)}`}>
                    Not set (owner decision OD-19)
                  </Link>
                ) : (
                  "Not set (OD-19)"
                )}
              </dd>
              <dt>Content viewer</dt>
              <dd>None in the console. Content is served by the tenant-data path.</dd>
            </dl>
          </PanelBody>
        </Panel>
      </div>

      <RecentAudit s={s} title="Access decisions" filter={(e) => e.row === 27 || e.row === 28} />
      {dlg.element}
    </div>
  );
}

function BreakGlassList({ s, rows }: { s: PreviewState; rows: BreakGlassRequest[] }) {
  if (rows.length === 0) {
    return (
      <EmptyState title="No break-glass requests" headingLevel={3}>
        None has been requested. A request needs an emergency justification and an independent
        approver.
      </EmptyState>
    );
  }
  return (
    <ul className="row-list">
      {[...rows].reverse().map((b) => (
        <li key={b.id}>
          <Link href={`/approvals/${b.approvalId}`} className="row-link">
            <span className="row-main">
              <span className="row-title block">
                {orgName(s, b.orgId)} · {b.scope}
              </span>
              <span className="row-sub block">
                <span className="mono">{b.id}</span> · {b.approvalId} ·{" "}
                {staffName(s, b.requestedBy)} · {formatUtc(b.requestedAt)}
              </span>
            </span>
            <StateBadge
              state={b.state === "blocked_no_maximum" ? "blocked: no maximum" : b.state}
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
