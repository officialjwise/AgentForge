"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { DataTable, EmptyState, Panel, PanelHeader, SelectField, TextField } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { formatDate } from "@/lib/format";
import { actions, actorOf, usePreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { PageHeader, StateBadge, StateGate } from "../../ui/kit";
import { staffName } from "../common";

export function OrganizationsScreen() {
  const s = usePreviewState();
  const focus = useSearchParams().get("focus");
  const dlg = useActionDialog();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("any");
  if (!s) return null;
  const me = actorOf(s);
  const rows = s.orgs.filter((o) => (status === "any" || o.status === status) && o.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="stack">
      <PageHeader
        panelId="organizations"
        title="Organizations"
        lede="Tenant operational metadata only: identifiers, plan, seats, status. No tenant content is reachable from the console."
      />
      <Panel aria-labelledby="orgs">
        <PanelHeader id="orgs" title="Directory" description="Suspension is protective (class A, at once, with a reason, notified to the tenant, nothing destroyed). Reinstatement needs a second approver (class B)." />
        <div className="toolbar" style={{ padding: "0 var(--af-panel-padding) var(--af-space-4)" }}>
          <TextField label="Search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Organization name" />
          <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="any">Any status</option>
            <option value="active">Active</option>
            <option value="trial">Trial</option>
            <option value="suspended">Suspended</option>
          </SelectField>
        </div>
        <StateGate label="organizations" emptyTitle="No organizations" emptyBody="No tenant exists yet.">
          {rows.length === 0 ? (
            <EmptyState title="No organization matches" headingLevel={3}>Change the search or the status filter.</EmptyState>
          ) : (
            <DataTable caption="Organizations">
              <thead>
                <tr>
                  <th scope="col">Organization</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Seats</th>
                  <th scope="col">Region</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="af-sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id} style={focus === o.id ? { background: "var(--af-color-accent-soft)" } : undefined}>
                    <td style={{ minWidth: "14rem", maxWidth: "22rem" }}>
                      <span className="block font-medium break-anywhere">{o.name}</span>
                      <span className="block subtle mono" style={{ fontSize: "var(--af-text-xs)" }}>{o.id} · since {formatDate(o.createdAt)}</span>
                      {o.suspension ? <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>Suspended by {staffName(s, o.suspension.by)}: {o.suspension.reason}</span> : null}
                    </td>
                    <td>{o.plan}</td>
                    <td className="tabular">{o.seats}</td>
                    <td className="mono" style={{ fontSize: "var(--af-text-xs)" }}>{o.region}</td>
                    <td><StateBadge state={o.status} /></td>
                    <td style={{ minWidth: "12rem" }}>
                      {o.status === "suspended" ? (
                        <GuardedButton
                          decision={decideInitiate(me, 4)}
                          attempt={() => actions.attempt(`Reinstate ${o.name}`, 4, o.name)}
                          onAllowed={() =>
                            dlg.open({
                              title: `Reinstate ${o.name}`,
                              cls: "B",
                              row: 4,
                              summary: <p>Reversing a protective action taken for cause needs a second approver. Proposing changes nothing until it is approved.</p>,
                              change: [{ field: "Status", before: "suspended", after: "active" }],
                              confirmLabel: "Confirm and propose",
                              run: (reason) => actions.proposeReinstate(o.id, reason),
                            })
                          }
                        >
                          Propose reinstatement
                        </GuardedButton>
                      ) : (
                        <GuardedButton
                          variant="danger"
                          decision={decideInitiate(me, 3)}
                          attempt={() => actions.attempt(`Suspend ${o.name}`, 3, o.name)}
                          onAllowed={() =>
                            dlg.open({
                              title: `Suspend ${o.name}`,
                              cls: "A",
                              row: 3,
                              summary: <p>Takes effect at once. Members lose access; no data is destroyed; the tenant is notified; a review item is created.</p>,
                              change: [{ field: "Status", before: o.status, after: "suspended" }],
                              confirmLabel: "Confirm suspension",
                              destructive: true,
                              run: (reason) => actions.suspendOrganization(o.id, reason),
                            })
                          }
                        >
                          Suspend
                        </GuardedButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </StateGate>
      </Panel>
      {dlg.element}
    </div>
  );
}
