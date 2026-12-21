"use client";

import {
  ArrowLeft,
  Building2,
  Clock,
  Eye,
  FlaskConical,
  Inbox,
  LifeBuoy,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, EmptyState, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { matrixRow } from "@/domain/matrix";
import type { Ticket } from "@/domain/types";
import { formatUtc } from "@/lib/format";
import {
  actions,
  actorOf,
  usePreviewState,
  type Outcome,
  type PreviewState,
} from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { GuardedButton } from "../../ui/Guarded";
import { TabPanel, Tabs } from "../../ui/Tabs";
import { toastOutcome } from "../../ui/Toaster";
import {
  ClassChip,
  OutcomeAlert,
  PageHeader,
  RowRef,
  ServiceNotice,
  StateBadge,
} from "../../ui/kit";
import { RecentAudit, orgName, staffName } from "../common";

const PRIORITY_ORDER = { urgent: 0, high: 1, normal: 2, low: 3 } as const;
const SCOPES = [
  { value: "One run (read-only)", label: "One run (read-only)" },
  { value: "One workspace (read-only)", label: "One workspace (read-only)" },
  { value: "Run logs for one run (redacted)", label: "Run logs for one run (redacted)" },
];

export function SupportScreen() {
  const s = usePreviewState();
  const params = useSearchParams();
  if (!s) return null;
  const ticket = s.tickets.find((t) => t.id === params.get("ticket"));
  return ticket ? <TicketWorkspace s={s} t={ticket} /> : <Queue s={s} />;
}

function Queue({ s }: { s: PreviewState }) {
  const open = s.tickets.filter((t) => t.state !== "resolved");
  const columns: GridColumn<Ticket>[] = [
    {
      id: "subject",
      header: "Ticket",
      minWidth: "18rem",
      sort: (t) => t.subject,
      cell: (t) => (
        <span className="block">
          <Link href={`?ticket=${t.id}`} className="font-medium">
            {t.subject}
          </Link>
          <span className="block subtle mono" style={{ fontSize: "var(--af-text-xs)" }}>
            {t.id}
          </span>
        </span>
      ),
    },
    {
      id: "org",
      header: "Organization",
      sort: (t) => orgName(s, t.orgId),
      cell: (t) => (
        <span className="truncate" title={orgName(s, t.orgId)} style={{ maxWidth: "13rem" }}>
          {orgName(s, t.orgId)}
        </span>
      ),
    },
    {
      id: "priority",
      header: "Priority",
      sort: (t) => PRIORITY_ORDER[t.priority],
      cell: (t) => <StateBadge state={t.priority === "urgent" ? "high" : t.priority} />,
    },
    {
      id: "state",
      header: "State",
      sort: (t) => t.state,
      cell: (t) => <StateBadge state={t.state} />,
    },
    {
      id: "assignee",
      header: "Assignee",
      cell: (t) =>
        t.assigneeId ? staffName(s, t.assigneeId) : <span className="subtle">Unassigned</span>,
      nowrap: true,
    },
    {
      id: "opened",
      header: "Opened",
      sort: (t) => t.openedAt,
      cell: (t) => <span className="mono subtle">{formatUtc(t.openedAt)}</span>,
      nowrap: true,
    },
  ];
  const pending = s.consents.filter((c) => c.state === "pending");
  return (
    <div className="stack">
      <PageHeader
        panelId="support"
        title="Support"
        lede="Tickets and redacted diagnostics. Tenant content is reachable only through a consent grant the tenant controls."
      />
      <ServiceNotice panelId="support" />
      <div className="kpis" role="list" aria-label="Queue summary">
        <div className="kpi" role="listitem">
          <span className="kpi-label">
            <Inbox size={14} aria-hidden="true" /> Open
          </span>
          <span className="kpi-value">{open.length}</span>
          <span className="kpi-note">new, open or waiting</span>
        </div>
        <div
          className="kpi"
          role="listitem"
          data-tone={open.some((t) => t.priority === "urgent") ? "danger" : undefined}
        >
          <span className="kpi-label">Urgent</span>
          <span className="kpi-value">{open.filter((t) => t.priority === "urgent").length}</span>
          <span className="kpi-note">first in the queue</span>
        </div>
        <div className="kpi" role="listitem">
          <span className="kpi-label">Waiting on customer</span>
          <span className="kpi-value">
            {open.filter((t) => t.state === "waiting_on_customer").length}
          </span>
          <span className="kpi-note">no action until they reply</span>
        </div>
        <div className="kpi" role="listitem">
          <span className="kpi-label">Consent requests pending</span>
          <span className="kpi-value">{pending.length}</span>
          <span className="kpi-note">the tenant decides</span>
        </div>
      </div>
      <div className="split">
        <Panel aria-labelledby="sup-q" className="panel-flush">
          <PanelHeader id="sup-q" title="Queue" description="Most urgent first." />
          <DataGrid
            caption="Support queue"
            rows={s.tickets}
            columns={columns}
            rowKey={(t) => t.id}
            searchText={(t) => `${t.id} ${t.subject} ${orgName(s, t.orgId)}`}
            searchPlaceholder="Search tickets"
            initialSort={{ id: "priority", dir: "asc" }}
            filters={[
              {
                id: "state",
                label: "State",
                options: ["new", "open", "waiting_on_customer", "resolved"].map((v) => ({
                  value: v,
                  label: v.replace(/_/g, " "),
                })),
                test: (t, v) => t.state === v,
              },
              {
                id: "priority",
                label: "Priority",
                options: ["urgent", "high", "normal", "low"].map((v) => ({ value: v, label: v })),
                test: (t, v) => t.priority === v,
              },
            ]}
            rowActions={(t) => [{ label: "Open ticket", href: `?ticket=${t.id}` }]}
            rowTone={(t) =>
              t.priority === "urgent" && t.state !== "resolved" ? "danger" : undefined
            }
            stateLabel="support tickets"
            empty={{
              title: "The queue is empty",
              body: "No ticket matches. Tickets arrive from the customer portal (14B).",
            }}
          />
        </Panel>
        <Panel aria-labelledby="sup-c">
          <PanelHeader
            id="sup-c"
            title="Consent requests"
            description="Requests you sent; the tenant grants, denies or lets them expire."
            actions={<Link href="/access">Delegated access</Link>}
          />
          {s.consents.length === 0 ? (
            <EmptyState title="No consent requests" headingLevel={3}>
              Request consent from a ticket when diagnostics are not enough.
            </EmptyState>
          ) : (
            <ul className="row-list">
              {[...s.consents].reverse().map((c) => (
                <li key={c.id}>
                  <Link href={`?ticket=${c.ticketId}`} className="row-link">
                    <span className="row-main">
                      <span className="row-title block">{c.scope}</span>
                      <span className="row-sub block">
                        <span className="mono">{c.id}</span> · {c.ticketId} · {orgName(s, c.orgId)}
                      </span>
                    </span>
                    <StateBadge state={c.state} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

type TabId = "diagnostics" | "access" | "request" | "activity";

function TicketWorkspace({ s, t }: { s: PreviewState; t: Ticket }) {
  const me = actorOf(s);
  const dlg = useActionDialog();
  const [tab, setTab] = useState<TabId>("diagnostics");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const write = decideInitiate(me, 47);
  const consent = decideInitiate(me, 27);
  const consents = s.consents.filter((c) => c.ticketId === t.id);
  const pending = consents.find((c) => c.state === "pending");
  const live = consents.find((c) => c.state === "granted");
  const tabs = [
    { id: "diagnostics" as const, label: "Diagnostics", count: t.diagnostics.length },
    { id: "access" as const, label: "Delegated access", count: consents.length },
    ...(t.requestedAction ? [{ id: "request" as const, label: "Requested action" }] : []),
    { id: "activity" as const, label: "Activity" },
  ];

  const openConsent = () =>
    dlg.open({
      title: `Request consent for ${t.id}`,
      cls: "consent",
      row: 27,
      summary:
        "The tenant receives the request and decides. Nothing is readable until an authorized tenant user grants it, within the scope and expiry the tenant chooses.",
      fields: [
        {
          name: "purpose",
          label: "Purpose shown to the tenant",
          type: "text",
          initial: t.subject,
          validate: (v) =>
            v.trim().length < 8 ? "Describe the purpose in a full sentence." : undefined,
        },
        {
          name: "scope",
          label: "Scope",
          type: "select",
          options: SCOPES,
          initial: SCOPES[0]!.value,
        },
      ],
      reasonRequired: false,
      confirmLabel: "Send request",
      run: (_reason, v) =>
        actions.requestConsent(
          t.id,
          v.purpose ?? t.subject,
          `${v.scope ?? SCOPES[0]!.value} · ${t.id}`,
        ),
    });
  const openState = (next: "open" | "resolved") =>
    dlg.open({
      title: next === "resolved" ? `Resolve ${t.id}` : `Reopen ${t.id}`,
      cls: "routine",
      row: 47,
      summary:
        next === "resolved"
          ? "The customer is told the ticket is resolved and can reopen it."
          : "The ticket returns to the open queue.",
      change: [{ field: "State", before: t.state.replace(/_/g, " "), after: next }],
      reasonRequired: false,
      stepUp: false,
      confirmLabel: next === "resolved" ? "Resolve" : "Reopen",
      run: () => actions.setTicketState(t.id, next),
    });

  const req = t.requestedAction;
  const reqDecision = req ? decideInitiate(me, req.row) : null;
  const canRoute = req && me.roles.includes("support_agent") && req.state === "requested";

  return (
    <div className="stack">
      <Link href="/support" className="inline-link" style={{ fontSize: "var(--af-text-xs)" }}>
        <ArrowLeft size={14} aria-hidden="true" /> Support queue
      </Link>
      <PageHeader
        panelId="support"
        title={t.subject}
        actions={
          t.state === "resolved" ? (
            <GuardedButton
              decision={write}
              attempt={() => actions.attempt(`Reopen ${t.id}`, 47, t.id)}
              onAllowed={() => openState("open")}
            >
              Reopen
            </GuardedButton>
          ) : (
            <GuardedButton
              variant="primary"
              decision={write}
              attempt={() => actions.attempt(`Resolve ${t.id}`, 47, t.id)}
              onAllowed={() => openState("resolved")}
            >
              Resolve
            </GuardedButton>
          )
        }
      />
      <div className="entity-meta" style={{ marginTop: "-0.5rem" }}>
        <span>
          <CopyValue value={t.id} />
        </span>
        <span>
          <Building2 size={13} aria-hidden="true" /> {orgName(s, t.orgId)}
        </span>
        <span>
          <StateBadge state={t.priority === "urgent" ? "high" : t.priority} />{" "}
          <StateBadge state={t.state} />
        </span>
        <span>
          <Clock size={13} aria-hidden="true" /> Opened {formatUtc(t.openedAt)}
        </span>
        <span>
          <UserRound size={13} aria-hidden="true" />{" "}
          {t.assigneeId ? staffName(s, t.assigneeId) : "Unassigned"}
        </span>
      </div>
      <ServiceNotice panelId="support" />

      <Panel aria-labelledby="tk-tabs" className="panel-flush">
        <h2 id="tk-tabs" className="af-sr-only">
          Ticket workspace
        </h2>
        <Tabs idBase="tk" label="Ticket sections" tabs={tabs} value={tab} onChange={setTab} />

        <TabPanel idBase="tk" id="diagnostics" value={tab}>
          <PanelBody>
            <p
              className="subtle"
              style={{ fontSize: "var(--af-text-xs)", marginBottom: "0.75rem" }}
            >
              Redacted diagnostics: states, codes and identifiers only, by the fixed bundle schema{" "}
              <span className="mono">support.diagnostics.bundleSchema</span>. No source, prompt, log
              line or file content.
            </p>
            <dl className="kv">
              {t.diagnostics.map((d) => (
                <div key={d.label} style={{ display: "contents" }}>
                  <dt>{d.label}</dt>
                  <dd className="mono">{d.value}</dd>
                </div>
              ))}
            </dl>
          </PanelBody>
        </TabPanel>

        <TabPanel idBase="tk" id="access" value={tab}>
          <PanelBody>
            <div className="stack" style={{ gap: "1rem" }}>
              <div className="actions" style={{ alignItems: "flex-start" }}>
                {pending ? (
                  <span className="muted" style={{ fontSize: "var(--af-text-sm)" }}>
                    Request <span className="mono">{pending.id}</span> is waiting for the tenant.
                  </span>
                ) : (
                  <GuardedButton
                    variant="primary"
                    decision={consent}
                    attempt={() => actions.attempt(`Request consent for ${t.id}`, 27, t.id)}
                    onAllowed={openConsent}
                  >
                    Request consent
                  </GuardedButton>
                )}
                <GuardedButton
                  decision={consent}
                  attempt={() => actions.attempt(`View delegated content for ${t.id}`, 27, t.id)}
                  onAllowed={() => setOutcome(actions.attemptContentView(t.id))}
                >
                  <Eye size={14} aria-hidden="true" /> View delegated content
                </GuardedButton>
              </div>
              <OutcomeAlert outcome={outcome} />
              {consents.length === 0 ? (
                <p className="muted">
                  No consent has been requested for this ticket. Without a live grant, every content
                  request is refused.
                </p>
              ) : (
                <ul
                  className="row-list"
                  style={{
                    border: "1px solid var(--af-color-border)",
                    borderRadius: "var(--panel-radius)",
                  }}
                >
                  {[...consents].reverse().map((c) => (
                    <li key={c.id} className="row-link" style={{ alignItems: "flex-start" }}>
                      <span className="row-main">
                        <span className="row-title block">{c.scope}</span>
                        <span className="row-sub block">{c.purpose}</span>
                        <span className="row-sub block">
                          <span className="mono">{c.id}</span> · requested by{" "}
                          {staffName(s, c.requestedBy)} · {formatUtc(c.requestedAt)}
                          {c.decidedAt ? ` · decided ${formatUtc(c.decidedAt)}` : ""}
                        </span>
                        <span className="row-sub block">{c.expiryNote}</span>
                      </span>
                      <StateBadge state={c.state} />
                    </li>
                  ))}
                </ul>
              )}
              {pending || live ? (
                <div className="sim-box" role="group" aria-labelledby="sim-tenant">
                  <p id="sim-tenant" className="sim-title">
                    <FlaskConical size={14} aria-hidden="true" /> Simulate the tenant (fixture
                    preview only)
                  </p>
                  <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                    A real tenant decides in its own workspace; the staff console can never grant
                    consent. These controls exist only so the preview can show each outcome.
                  </p>
                  <div className="actions" style={{ marginTop: "0.5rem" }}>
                    {pending ? (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            toastOutcome(
                              actions.simulateTenantDecision(pending.id, "granted"),
                              "Tenant granted (simulated)",
                            )
                          }
                        >
                          Grant
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            toastOutcome(
                              actions.simulateTenantDecision(pending.id, "denied"),
                              "Tenant denied (simulated)",
                            )
                          }
                        >
                          Deny
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            toastOutcome(
                              actions.simulateTenantDecision(pending.id, "expired"),
                              "Request expired (simulated)",
                            )
                          }
                        >
                          Let it expire
                        </Button>
                      </>
                    ) : null}
                    {live ? (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            toastOutcome(
                              actions.simulateTenantDecision(live.id, "revoked"),
                              "Tenant revoked (simulated)",
                            )
                          }
                        >
                          Revoke grant
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            toastOutcome(
                              actions.simulateTenantDecision(live.id, "expired"),
                              "Grant expired (simulated)",
                            )
                          }
                        >
                          Expire grant
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </PanelBody>
        </TabPanel>

        {req && reqDecision ? (
          <TabPanel idBase="tk" id="request" value={tab}>
            <PanelBody>
              <div className="stack" style={{ gap: "0.75rem" }}>
                <p className="font-medium">{req.label}</p>
                <p className="chip-list">
                  <ClassChip cls={matrixRow(req.row).cls} /> <RowRef row={req.row} />{" "}
                  <StateBadge state={req.state} />
                </p>
                <p className="muted" style={{ fontSize: "var(--af-text-sm)" }}>
                  Support proposes (P on row {req.row}); a Super or Security Administrator executes
                  this protective action. Support never acts on a customer account directly.
                </p>
                <div className="actions">
                  {req.state !== "requested" ? (
                    <span className="subtle">
                      {req.state === "routed" ? "Routed to an administrator." : "Completed."}
                    </span>
                  ) : canRoute ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setOutcome(actions.routeRequestedAction(t.id))}
                    >
                      <LifeBuoy size={14} aria-hidden="true" /> Route to an administrator
                    </Button>
                  ) : (
                    <GuardedButton
                      variant="primary"
                      decision={reqDecision}
                      attempt={() => actions.attempt(req.label, req.row, t.id)}
                      onAllowed={() => setOutcome(actions.routeRequestedAction(t.id))}
                    >
                      {req.label}
                    </GuardedButton>
                  )}
                </div>
                <OutcomeAlert outcome={outcome} />
              </div>
            </PanelBody>
          </TabPanel>
        ) : null}

        <TabPanel idBase="tk" id="activity" value={tab}>
          <RecentAudit
            s={s}
            title="Ticket activity"
            limit={10}
            filter={(e) => e.target.includes(t.id)}
          />
        </TabPanel>
      </Panel>
      {dlg.element}
    </div>
  );
}
