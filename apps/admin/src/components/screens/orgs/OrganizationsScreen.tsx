"use client";

import { Building2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import type { Organization } from "@/domain/types";
import { formatDate, formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { GuardedButton } from "../../ui/Guarded";
import { toastOutcome } from "../../ui/Toaster";
import { Kpi, KpiStrip, PageHeader, RowRef, StateBadge } from "../../ui/kit";
import { RecentAudit, staffName } from "../common";

export function OrganizationsScreen() {
  const s = usePreviewState();
  const params = useSearchParams();
  const dlg = useActionDialog();
  if (!s) return null;
  const me = actorOf(s);
  const selectedId = params.get("org") ?? params.get("focus");
  const selected = s.orgs.find((o) => o.id === selectedId) ?? null;
  const suspend = decideInitiate(me, 3);
  const reinstate = decideInitiate(me, 4);

  const openSuspend = (o: Organization) =>
    dlg.open({
      title: `Suspend ${o.name}`,
      cls: "A",
      row: 3,
      summary: (
        <p>
          Takes effect at once. Members lose access; no data is destroyed; the tenant is notified; a
          review item is created.
        </p>
      ),
      change: [{ field: "Status", before: o.status, after: "suspended" }],
      confirmLabel: "Confirm suspension",
      destructive: true,
      run: (reason) => actions.suspendOrganization(o.id, reason),
    });
  const openReinstate = (o: Organization) =>
    dlg.open({
      title: `Reinstate ${o.name}`,
      cls: "B",
      row: 4,
      summary: (
        <p>
          Reversing a protective action taken for cause needs a second approver. Proposing changes
          nothing until it is approved.
        </p>
      ),
      change: [{ field: "Status", before: "suspended", after: "active" }],
      confirmLabel: "Confirm and propose",
      run: (reason) => actions.proposeReinstate(o.id, reason),
    });

  const columns: GridColumn<Organization>[] = [
    {
      id: "name",
      header: "Organization",
      minWidth: "16rem",
      sort: (o) => o.name,
      cell: (o) => (
        <span className="block" style={{ maxWidth: "22rem" }}>
          <Link
            href={`?org=${o.id}`}
            scroll={false}
            className="font-medium truncate"
            title={o.name}
            aria-current={selected?.id === o.id ? "true" : undefined}
          >
            {o.name}
          </Link>
          <span className="block subtle mono" style={{ fontSize: "var(--af-text-xs)" }}>
            {o.id}
          </span>
        </span>
      ),
    },
    { id: "plan", header: "Plan", sort: (o) => o.plan, cell: (o) => o.plan, nowrap: true },
    {
      id: "seats",
      header: "Seats",
      sort: (o) => o.seats,
      align: "end",
      cell: (o) => <span className="tabular">{o.seats}</span>,
    },
    {
      id: "region",
      header: "Region",
      sort: (o) => o.region,
      cell: (o) => <span className="mono subtle">{o.region}</span>,
      nowrap: true,
    },
    {
      id: "since",
      header: "Since",
      sort: (o) => o.createdAt,
      defaultHidden: true,
      cell: (o) => <span className="mono subtle">{formatDate(o.createdAt)}</span>,
      nowrap: true,
    },
    {
      id: "status",
      header: "Status",
      sort: (o) => o.status,
      cell: (o) => <StateBadge state={o.status} />,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        panelId="organizations"
        title="Organizations"
        lede="Tenant operational metadata only: identifiers, plan, seats and status. No tenant content is reachable from the console."
      />
      <KpiStrip label="Organization summary">
        <Kpi icon={Building2} label="Organizations" value={s.orgs.length} note="all tenants" />
        <Kpi
          label="Active"
          value={s.orgs.filter((o) => o.status === "active").length}
          note="members have access"
        />
        <Kpi
          label="Trial"
          value={s.orgs.filter((o) => o.status === "trial").length}
          note="limited compute"
        />
        <Kpi
          label="Suspended"
          value={s.orgs.filter((o) => o.status === "suspended").length}
          note="reinstatement is class B"
          tone={s.orgs.some((o) => o.status === "suspended") ? "warning" : undefined}
        />
        <Kpi
          label="Seats"
          value={s.orgs.reduce((n, o) => n + o.seats, 0).toLocaleString("en-US")}
          note="sum across organizations"
        />
      </KpiStrip>
      <div className="split">
        <Panel aria-labelledby="orgs" className="panel-flush">
          <PanelHeader
            id="orgs"
            title="Directory"
            description="Select an organization to review it and act on it."
          />
          <DataGrid
            caption="Organizations"
            rows={s.orgs}
            columns={columns}
            rowKey={(o) => o.id}
            searchText={(o) => `${o.name} ${o.id} ${o.plan} ${o.region}`}
            searchPlaceholder="Search name, ID or plan"
            filters={[
              {
                id: "status",
                label: "Status",
                options: ["active", "trial", "suspended"].map((v) => ({ value: v, label: v })),
                test: (o, v) => o.status === v,
              },
              {
                id: "region",
                label: "Region",
                options: Array.from(new Set(s.orgs.map((o) => o.region))).map((v) => ({
                  value: v,
                  label: v,
                })),
                test: (o, v) => o.region === v,
              },
            ]}
            rowActions={(o) => [
              { label: "Open", href: `?org=${o.id}` },
              o.status === "suspended"
                ? {
                    label: reinstate.ok
                      ? "Propose reinstatement"
                      : "Propose reinstatement (not permitted)",
                    onSelect: () =>
                      reinstate.ok
                        ? openReinstate(o)
                        : toastOutcome(
                            actions.attempt(`Reinstate ${o.name}`, 4, o.name),
                            "Refused",
                          ),
                  }
                : {
                    label: suspend.ok ? "Suspend" : "Suspend (not permitted)",
                    danger: true,
                    onSelect: () =>
                      suspend.ok
                        ? openSuspend(o)
                        : toastOutcome(actions.attempt(`Suspend ${o.name}`, 3, o.name), "Refused"),
                  },
            ]}
            rowTone={(o) => (o.status === "suspended" ? "warning" : undefined)}
            stateLabel="organizations"
            empty={{ title: "No organization matches", body: "Change the search or a filter." }}
          />
        </Panel>
        {selected ? (
          <OrgDetail s={s} o={selected} onSuspend={openSuspend} onReinstate={openReinstate} />
        ) : (
          <Panel aria-labelledby="org-none">
            <PanelHeader id="org-none" title="No organization selected" />
            <PanelBody>
              <p className="muted">
                Select an organization to see its metadata, the actions your role holds and its
                audited history.
              </p>
            </PanelBody>
          </Panel>
        )}
      </div>
      {dlg.element}
    </div>
  );
}

function OrgDetail({
  s,
  o,
  onSuspend,
  onReinstate,
}: {
  s: PreviewState;
  o: Organization;
  onSuspend: (o: Organization) => void;
  onReinstate: (o: Organization) => void;
}) {
  const me = actorOf(s);
  return (
    <div className="stack">
      <Panel aria-labelledby="org-d">
        <PanelHeader
          id="org-d"
          title={o.name}
          description="Operational metadata"
          actions={<StateBadge state={o.status} />}
        />
        <PanelBody>
          <dl className="kv kv-tight">
            <dt>Identifier</dt>
            <dd>
              <CopyValue value={o.id} />
            </dd>
            <dt>Plan</dt>
            <dd>{o.plan}</dd>
            <dt>Seats</dt>
            <dd className="tabular">{o.seats}</dd>
            <dt>Region</dt>
            <dd className="mono">{o.region}</dd>
            <dt>Created</dt>
            <dd className="mono">{formatUtc(o.createdAt)}</dd>
            {o.suspension ? (
              <>
                <dt>Suspended</dt>
                <dd>
                  {formatUtc(o.suspension.at)} by {staffName(s, o.suspension.by)}:{" "}
                  {o.suspension.reason}
                </dd>
              </>
            ) : null}
            <dt>Tenant content</dt>
            <dd className="muted">
              Not reachable from the console. Support reads only through a tenant-granted consent.
            </dd>
          </dl>
          <div className="actions" style={{ marginTop: "1rem", alignItems: "flex-start" }}>
            {o.status === "suspended" ? (
              <GuardedButton
                decision={decideInitiate(me, 4)}
                attempt={() => actions.attempt(`Reinstate ${o.name}`, 4, o.name)}
                onAllowed={() => onReinstate(o)}
              >
                Propose reinstatement
              </GuardedButton>
            ) : (
              <GuardedButton
                variant="danger"
                decision={decideInitiate(me, 3)}
                attempt={() => actions.attempt(`Suspend ${o.name}`, 3, o.name)}
                onAllowed={() => onSuspend(o)}
              >
                Suspend
              </GuardedButton>
            )}
          </div>
          <p className="subtle" style={{ marginTop: "0.75rem", fontSize: "var(--af-text-xs)" }}>
            Suspension <RowRef row={3} /> · reinstatement <RowRef row={4} />
          </p>
        </PanelBody>
      </Panel>
      <RecentAudit
        s={s}
        title="Audited changes"
        limit={5}
        filter={(e) => e.target === o.name || e.target.includes(o.id)}
      />
    </div>
  );
}
