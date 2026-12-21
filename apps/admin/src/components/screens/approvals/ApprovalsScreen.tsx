"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge, DataTable, EmptyState, Panel, PanelHeader, SelectField, TextField } from "@agentforge/ui/react";
import { decideApprove } from "@/domain/decide";
import type { Approval } from "@/domain/types";
import { formatUtc } from "@/lib/format";
import { actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { ClassChip, PageHeader, RowRef, StateBadge, StateGate } from "../../ui/kit";
import { staffName } from "../common";

type View = "awaiting" | "mine" | "open" | "all";
const VIEWS: { value: View; label: string }[] = [
  { value: "awaiting", label: "Awaiting my decision" },
  { value: "mine", label: "My proposals" },
  { value: "open", label: "All open" },
  { value: "all", label: "All, including decided" },
];
const OPEN: Approval["state"][] = ["proposed", "cooling_off"];

function filterBy(s: PreviewState, view: View): Approval[] {
  const me = actorOf(s);
  const list = [...s.approvals].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  switch (view) {
    case "awaiting":
      return list.filter((a) => a.state === "proposed" && a.proposerId !== me.id && decideApprove(me, a).ok);
    case "mine":
      return list.filter((a) => a.proposerId === me.id);
    case "open":
      return list.filter((a) => OPEN.includes(a.state));
    default:
      return list;
  }
}

export function ApprovalsScreen() {
  const s = usePreviewState();
  const params = useSearchParams();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cls, setCls] = useState("any");
  if (!s) return null;
  const view = (VIEWS.find((v) => v.value === params.get("view"))?.value ?? "awaiting") as View;
  const rows = filterBy(s, view).filter(
    (a) => (cls === "any" || a.cls === cls) && `${a.id} ${a.title} ${a.target.label}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const me = actorOf(s);
  const auditorOnly = me.roles.length === 1 && me.roles[0] === "platform_auditor";

  return (
    <div className="stack">
      <PageHeader
        panelId="approvals"
        title="Approvals"
        lede="Class B needs a second person; class C needs a genuinely independent one and never falls back to self-approval. Nobody approves their own proposal."
      />
      <Panel aria-labelledby="apr-list">
        <PanelHeader id="apr-list" title={VIEWS.find((v) => v.value === view)!.label} description={auditorOnly ? "Read-only: the Platform Auditor reviews approvals and cannot decide them." : `${rows.length} shown`} />
        <div className="toolbar" style={{ padding: "0 var(--af-panel-padding) var(--af-space-4)" }}>
          <SelectField label="View" value={view} onChange={(e) => router.replace(`/approvals?view=${e.target.value}`)}>
            {VIEWS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </SelectField>
          <SelectField label="Class" value={cls} onChange={(e) => setCls(e.target.value)}>
            <option value="any">Any class</option>
            <option value="B">Class B</option>
            <option value="C">Class C</option>
          </SelectField>
          <TextField label="Filter" type="search" placeholder="ID, title or target" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <StateGate label="approvals" emptyTitle="No approvals" emptyBody="There are no approval requests in this view.">
          {rows.length === 0 ? (
            <EmptyState title="Nothing in this view" headingLevel={3}>
              {view === "awaiting" ? "No proposal is waiting for a decision you are eligible to make." : "No approval matches the filters."}
            </EmptyState>
          ) : (
            <DataTable caption="Approval requests">
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">Class</th>
                  <th scope="col">Proposer</th>
                  <th scope="col">Created</th>
                  <th scope="col">State</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td style={{ minWidth: "16rem" }}>
                      <Link href={`/approvals/${a.id}`} className="font-medium">
                        {a.title}
                      </Link>
                      <span className="block subtle mono" style={{ fontSize: "var(--af-text-xs)" }}>
                        {a.id} · <RowRef row={a.row} />
                      </span>
                    </td>
                    <td>
                      <ClassChip cls={a.cls} />
                      {a.mode === "single_operator" ? (
                        <Badge tone="warning" className="ml-1">
                          single operator
                        </Badge>
                      ) : null}
                    </td>
                    <td>{staffName(s, a.proposerId)}</td>
                    <td className="tabular" style={{ whiteSpace: "nowrap" }}>
                      {formatUtc(a.createdAt)}
                    </td>
                    <td>
                      <StateBadge state={a.state} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </StateGate>
      </Panel>
    </div>
  );
}
