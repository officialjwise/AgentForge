"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge, Panel } from "@agentforge/ui/react";
import { decideApprove } from "@/domain/decide";
import type { Approval } from "@/domain/types";
import { formatUtc } from "@/lib/format";
import { actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { TabPanel, Tabs } from "../../ui/Tabs";
import { ClassChip, PageHeader, RowRef, StateBadge } from "../../ui/kit";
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
      return list.filter(
        (a) => a.state === "proposed" && a.proposerId !== me.id && decideApprove(me, a).ok,
      );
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
  if (!s) return null;
  const view = (VIEWS.find((v) => v.value === params.get("view"))?.value ?? "awaiting") as View;
  const rows = filterBy(s, view);
  const me = actorOf(s);
  const auditorOnly = me.roles.length === 1 && me.roles[0] === "platform_auditor";
  const columns: GridColumn<Approval>[] = [
    {
      id: "title",
      header: "Request",
      minWidth: "18rem",
      sort: (a) => a.title,
      cell: (a) => (
        <span className="block">
          <Link href={`/approvals/${a.id}`} className="font-medium">
            {a.title}
          </Link>
          <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>
            <span className="mono">{a.id}</span> · <RowRef row={a.row} />
          </span>
        </span>
      ),
    },
    {
      id: "class",
      header: "Class",
      sort: (a) => a.cls,
      nowrap: true,
      cell: (a) => (
        <span className="chip-list" style={{ flexWrap: "nowrap" }}>
          <ClassChip cls={a.cls} />
          {a.mode === "single_operator" ? <Badge tone="warning">single operator</Badge> : null}
        </span>
      ),
    },
    {
      id: "target",
      header: "Target",
      sort: (a) => a.target.label,
      cell: (a) => (
        <span className="truncate" title={a.target.label} style={{ maxWidth: "14rem" }}>
          {a.target.label}
        </span>
      ),
    },
    {
      id: "proposer",
      header: "Proposer",
      sort: (a) => staffName(s, a.proposerId),
      nowrap: true,
      cell: (a) => staffName(s, a.proposerId),
    },
    {
      id: "approver",
      header: "Approver",
      nowrap: true,
      defaultHidden: true,
      cell: (a) => (a.approverId ? staffName(s, a.approverId) : <span className="subtle">—</span>),
    },
    {
      id: "created",
      header: "Created",
      sort: (a) => a.createdAt,
      nowrap: true,
      cell: (a) => <span className="mono subtle">{formatUtc(a.createdAt)}</span>,
    },
    {
      id: "state",
      header: "State",
      sort: (a) => a.state,
      cell: (a) => <StateBadge state={a.state} />,
    },
  ];
  return (
    <div className="stack">
      <PageHeader
        panelId="approvals"
        title="Approvals"
        lede="Class B needs a second person; class C needs a genuinely independent one and never falls back to self-approval. Nobody approves their own proposal."
      />
      <Panel aria-labelledby="apr-list" className="panel-flush">
        <h2 id="apr-list" className="af-sr-only">
          Approval requests
        </h2>
        <Tabs
          idBase="apr"
          label="Approval views"
          tabs={VIEWS.map((v) => ({
            id: v.value,
            label: v.label,
            count: filterBy(s, v.value).length,
          }))}
          value={view}
          onChange={(v) => router.replace(`/approvals?view=${v}`, { scroll: false })}
        />
        <TabPanel idBase="apr" id={view} value={view}>
          {auditorOnly ? (
            <p
              className="subtle"
              style={{
                padding: "0.625rem var(--af-panel-padding) 0",
                fontSize: "var(--af-text-xs)",
              }}
            >
              Read-only: the Platform Auditor reviews approvals and cannot decide them.
            </p>
          ) : null}
          <DataGrid
            key={view}
            caption="Approval requests"
            rows={rows}
            columns={columns}
            rowKey={(a) => a.id}
            searchText={(a) => `${a.id} ${a.title} ${a.target.label} ${staffName(s, a.proposerId)}`}
            searchPlaceholder="Search ID, title or target"
            filters={[
              {
                id: "cls",
                label: "Class",
                options: [
                  { value: "B", label: "Class B" },
                  { value: "C", label: "Class C" },
                ],
                test: (a, v) => a.cls === v,
              },
              {
                id: "state",
                label: "State",
                options: Array.from(new Set(rows.map((a) => a.state))).map((st) => ({
                  value: st,
                  label: st.replace(/_/g, " "),
                })),
                test: (a, v) => a.state === v,
              },
            ]}
            rowActions={(a) => [
              {
                label:
                  a.proposerId !== me.id && a.state === "proposed" && decideApprove(me, a).ok
                    ? "Review and decide"
                    : "Open",
                href: `/approvals/${a.id}`,
              },
            ]}
            rowTone={(a) => (a.cls === "C" && OPEN.includes(a.state) ? "danger" : undefined)}
            stateLabel="approvals"
            empty={
              view === "awaiting"
                ? {
                    title: "Nothing awaits your decision",
                    body: "No proposal is waiting for a decision you are eligible to make.",
                  }
                : { title: "Nothing in this view", body: "No approval matches." }
            }
          />
        </TabPanel>
      </Panel>
    </div>
  );
}
