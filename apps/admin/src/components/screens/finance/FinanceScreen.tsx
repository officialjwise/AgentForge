"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Alert, Panel, PanelHeader, SegmentedControl } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { cellNote, verbsFor } from "@/domain/matrix";
import type { RoleId } from "@/domain/roles";
import { formatAmount } from "@/lib/format";
import {
  actions,
  actorOf,
  INVOICES,
  PERIODS,
  SUBSCRIPTIONS,
  TEST_CURRENCY,
  usePreviewState,
  type PreviewState,
} from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { ColumnChart } from "../../ui/charts";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { GuardedButton } from "../../ui/Guarded";
import { toastOutcome } from "../../ui/Toaster";
import {
  Freshness,
  Kpi,
  KpiStrip,
  PageHeader,
  ServiceNotice,
  StateBadge,
  StateGate,
  SyntheticTag,
  UnavailableReason,
} from "../../ui/kit";
import { orgName } from "../common";

const AMOUNT = /^\d{1,6}(\.\d{1,2})?$/;

function costScope(roles: readonly RoleId[]): "all" | "infra" | "model" | "both" | "none" {
  if (!verbsFor(roles, 34).has("R")) return "none";
  const full = roles.some(
    (r) => verbsFor([r], 34).has("R") && cellNote(34, r) !== "own_domain_cost",
  );
  if (full) return "all";
  const infra = roles.includes("infra_admin");
  const model = roles.includes("ai_ops_admin");
  return infra && model ? "both" : infra ? "infra" : "model";
}

type Adj = PreviewState["adjustments"][number];
type Plan = PreviewState["plans"][number];
type Sub = (typeof SUBSCRIPTIONS)[number];
type Invoice = (typeof INVOICES)[number];

function Ledger({ s }: { s: PreviewState }) {
  const me = actorOf(s);
  const [period, setPeriod] = useState(PERIODS[PERIODS.length - 1]!.period);
  const scope = costScope(me.roles);
  const p = PERIODS.find((x) => x.period === period) ?? PERIODS[0]!;
  const cost = p.infraCost + p.modelCost + p.otherCost;
  const margin = p.revenue - cost;
  const series =
    scope === "all"
      ? [
          { label: "Revenue", values: PERIODS.map((x) => x.revenue) },
          {
            label: "Total cost",
            values: PERIODS.map((x) => x.infraCost + x.modelCost + x.otherCost),
          },
        ]
      : [
          ...(scope === "infra" || scope === "both"
            ? [{ label: "Infrastructure cost", values: PERIODS.map((x) => x.infraCost) }]
            : []),
          ...(scope === "model" || scope === "both"
            ? [{ label: "Model cost", values: PERIODS.map((x) => x.modelCost) }]
            : []),
        ];
  return (
    <Panel aria-labelledby="ledger-t">
      <PanelHeader
        id="ledger-t"
        title={scope === "all" ? "Revenue, cost and margin" : "Your domain's cost"}
        description={
          scope === "all"
            ? `Matrix row 34. Synthetic ledger in the ISO 4217 test code ${TEST_CURRENCY}.`
            : "Matrix row 34, note ³: your role reads the cost of its own domain only. Revenue and margin are not shown."
        }
        actions={
          <span className="panel-head-tags">
            <SyntheticTag />
            <SegmentedControl
              name="period"
              legend="Period"
              value={period}
              options={PERIODS.map((x) => ({ value: x.period, label: x.period }))}
              onChange={setPeriod}
            />
          </span>
        }
      />
      <StateGate
        label="the ledger"
        emptyTitle="No ledger entries for this period"
        emptyBody="Nothing was recorded; this is distinct from a zero total."
      >
        <div className="ledger">
          <KpiStrip label={`Ledger for ${p.period} (synthetic)`}>
            {scope === "all" ? (
              <>
                <Kpi
                  label="Revenue"
                  value={formatAmount(p.revenue, TEST_CURRENCY)}
                  note={`period ${p.period}`}
                />
                <Kpi label="Infrastructure cost" value={formatAmount(p.infraCost, TEST_CURRENCY)} />
                <Kpi label="Model cost" value={formatAmount(p.modelCost, TEST_CURRENCY)} />
                <Kpi label="Other cost" value={formatAmount(p.otherCost, TEST_CURRENCY)} />
                <Kpi
                  label="Margin"
                  value={formatAmount(margin, TEST_CURRENCY)}
                  note={`${((margin / p.revenue) * 100).toFixed(1)} % of revenue`}
                />
              </>
            ) : null}
            {scope === "infra" || scope === "both" ? (
              <Kpi
                label="Infrastructure cost"
                value={formatAmount(p.infraCost, TEST_CURRENCY)}
                note={`period ${p.period}`}
              />
            ) : null}
            {scope === "model" || scope === "both" ? (
              <Kpi
                label="Model cost"
                value={formatAmount(p.modelCost, TEST_CURRENCY)}
                note={`period ${p.period}`}
              />
            ) : null}
          </KpiStrip>
          <div className="chart-body">
            <ColumnChart
              caption={`${scope === "all" ? "Revenue and total cost" : "Domain cost"} per calendar month, ${TEST_CURRENCY} test code (synthetic)`}
              categories={PERIODS.map((x) => x.period)}
              series={series}
              unit={TEST_CURRENCY}
              height={170}
              format={(v) => formatAmount(v, TEST_CURRENCY)}
            />
            <Freshness window={`calendar month ${p.period}, UTC`} />
          </div>
        </div>
      </StateGate>
    </Panel>
  );
}

export function FinanceScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  if (!s) return null;
  const me = actorOf(s);
  const seesPlans = verbsFor(me.roles, 31).size > 0;
  const seesLedger = costScope(me.roles) !== "none";
  const seesAdjustments = verbsFor(me.roles, 33).size > 0;
  const isFinance = me.roles.includes("finance_admin");
  const propose = decideInitiate(me, 33);
  const orgOptions = s.orgs.map((o) => ({ value: o.id, label: o.name }));
  const pendingPlan = (p: Plan) =>
    s.approvals.find(
      (a) =>
        a.kind === "plan_definition" &&
        a.ref?.planId === p.id &&
        (a.state === "proposed" || a.state === "cooling_off"),
    );
  const reconcile = (a: Adj) =>
    toastOutcome(actions.reconcileAdjustment(a.id), isFinance ? undefined : "Refused");

  const openProposal = () =>
    dlg.open({
      title: "Propose a credit or refund",
      cls: "B or C²",
      row: 33,
      summary: (
        <p>
          Thresholds are open (OD-21), so every adjustment is at least class B and needs a second
          approver. Amounts are synthetic, in {TEST_CURRENCY}.
        </p>
      ),
      fields: [
        {
          name: "org",
          label: "Organization",
          type: "select",
          options: orgOptions,
          initial: orgOptions[0]?.value,
        },
        {
          name: "kind",
          label: "Type",
          type: "select",
          options: [
            { value: "credit", label: "Credit" },
            { value: "refund", label: "Refund" },
          ],
          initial: "credit",
        },
        {
          name: "amount",
          label: `Amount (${TEST_CURRENCY})`,
          type: "text",
          mono: true,
          hint: "Up to 6 digits and 2 decimals",
          validate: (v) =>
            !AMOUNT.test(v.trim())
              ? "Enter an amount such as 120.00."
              : Number(v) <= 0
                ? "The amount must be more than zero."
                : undefined,
        },
      ],
      confirmLabel: "Propose adjustment",
      run: (reason, v) =>
        actions.proposeAdjustment(
          v.org ?? "",
          (v.kind as "credit" | "refund") ?? "credit",
          Number(v.amount).toFixed(2),
          reason,
        ),
    });

  const adjColumns: GridColumn<Adj>[] = [
    {
      id: "id",
      header: "Adjustment",
      sort: (a) => a.id,
      nowrap: true,
      cell: (a) => (
        <span className="block">
          <span className="mono">{a.id}</span>
          {a.approvalId ? (
            <Link
              href={`/approvals/${a.approvalId}`}
              className="block mono"
              style={{ fontSize: "var(--af-text-xs)" }}
            >
              {a.approvalId}
            </Link>
          ) : null}
        </span>
      ),
    },
    {
      id: "org",
      header: "Organization",
      sort: (a) => orgName(s, a.org),
      cell: (a) => (
        <span className="truncate-cell" title={orgName(s, a.org)}>
          {orgName(s, a.org)}
        </span>
      ),
    },
    { id: "kind", header: "Type", sort: (a) => a.kind, cell: (a) => a.kind },
    {
      id: "amount",
      header: "Amount",
      sort: (a) => Number(a.amount),
      align: "end",
      nowrap: true,
      cell: (a) => <span className="tabular">{formatAmount(a.amount, TEST_CURRENCY)}</span>,
    },
    {
      id: "state",
      header: "State",
      sort: (a) => a.state,
      cell: (a) => <StateBadge state={a.state} />,
    },
    {
      id: "reconciled",
      header: "Reconciled",
      sort: (a) => (a.reconciled ? 1 : 0),
      cell: (a) =>
        a.reconciled ? <StateBadge state="verified" /> : <span className="subtle">not yet</span>,
    },
  ];
  const planColumns: GridColumn<Plan>[] = [
    { id: "name", header: "Plan", sort: (p) => p.name, cell: (p) => p.name },
    {
      id: "revision",
      header: "Revision",
      sort: (p) => p.revision,
      align: "end",
      cell: (p) => <span className="tabular">{p.revision}</span>,
    },
    {
      id: "price",
      header: "Price",
      nowrap: true,
      cell: () => <span className="subtle">Not recorded</span>,
    },
    {
      id: "status",
      header: "Status",
      cell: (p) => {
        const pending = pendingPlan(p);
        return pending ? (
          <Link href={`/approvals/${pending.id}`} className="inline-link">
            <StateBadge state="in_review" /> <span className="mono">{pending.id}</span>
          </Link>
        ) : (
          <StateBadge state={p.status} />
        );
      },
    },
  ];
  const subColumns: GridColumn<Sub>[] = [
    {
      id: "org",
      header: "Organization",
      sort: (x) => orgName(s, x.org),
      cell: (x) => (
        <span className="truncate-cell" title={orgName(s, x.org)}>
          {orgName(s, x.org)}
        </span>
      ),
    },
    { id: "plan", header: "Plan", sort: (x) => x.plan, nowrap: true, cell: (x) => x.plan },
    {
      id: "seats",
      header: "Seats",
      sort: (x) => x.seats,
      align: "end",
      cell: (x) => <span className="tabular">{x.seats}</span>,
    },
    {
      id: "state",
      header: "State",
      sort: (x) => x.state,
      cell: (x) => <StateBadge state={x.state} />,
    },
    {
      id: "renews",
      header: "Renews",
      sort: (x) => x.renews,
      nowrap: true,
      cell: (x) => <span className="tabular">{x.renews}</span>,
    },
  ];
  const invColumns: GridColumn<Invoice>[] = [
    {
      id: "id",
      header: "Invoice",
      sort: (i) => i.id,
      nowrap: true,
      cell: (i) => <CopyValue value={i.id} label="invoice ID" />,
    },
    {
      id: "org",
      header: "Organization",
      sort: (i) => orgName(s, i.org),
      cell: (i) => (
        <span className="truncate-cell" title={orgName(s, i.org)}>
          {orgName(s, i.org)}
        </span>
      ),
    },
    {
      id: "period",
      header: "Period",
      sort: (i) => i.period,
      nowrap: true,
      cell: (i) => <span className="tabular">{i.period}</span>,
    },
    {
      id: "amount",
      header: "Amount",
      sort: (i) => Number(i.amount),
      align: "end",
      nowrap: true,
      cell: (i) => <span className="tabular">{formatAmount(i.amount, TEST_CURRENCY)}</span>,
    },
    {
      id: "state",
      header: "State",
      sort: (i) => i.state,
      cell: (i) => <StateBadge state={i.state} />,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        panelId="finance"
        title="Finance"
        lede="Plans, subscriptions, invoices, adjustments and the cost ledger. Prices are not recorded: they are owner and legal decisions."
        actions={
          seesAdjustments ? (
            <GuardedButton
              size="md"
              variant="primary"
              decision={propose}
              attempt={() => actions.attempt("Propose an adjustment", 33, "adjustment")}
              onAllowed={openProposal}
            >
              <Plus size={16} aria-hidden="true" /> Propose adjustment
            </GuardedButton>
          ) : undefined
        }
      />
      <ServiceNotice panelId="finance" />

      {seesLedger ? <Ledger s={s} /> : null}

      {seesAdjustments ? (
        <Panel aria-labelledby="adj-t" className="panel-flush">
          <PanelHeader
            id="adj-t"
            title="Adjustments"
            description="Proposed → approved or rejected → posted → reconciled. Reconciliation is the Finance Administrator's."
            actions={<SyntheticTag />}
          />
          {!isFinance ? (
            <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}>
              <UnavailableReason id="rec-why">
                Only a Finance Administrator reconciles adjustments against the ledger. Choosing it
                records the refused attempt.
              </UnavailableReason>
            </div>
          ) : null}
          <DataGrid
            caption="Adjustments"
            rows={[...s.adjustments].reverse()}
            columns={adjColumns}
            rowKey={(a) => a.id}
            searchText={(a) => `${a.id} ${orgName(s, a.org)} ${a.approvalId ?? ""}`}
            searchPlaceholder="Search adjustments"
            filters={[
              {
                id: "state",
                label: "State",
                options: ["proposed", "approved", "rejected", "posted"].map((v) => ({
                  value: v,
                  label: v,
                })),
                test: (a, v) => a.state === v,
              },
              {
                id: "kind",
                label: "Type",
                options: [
                  { value: "credit", label: "credit" },
                  { value: "refund", label: "refund" },
                ],
                test: (a, v) => a.kind === v,
              },
            ]}
            rowActions={(a) => [
              ...(a.approvalId
                ? [{ label: "Open the approval", href: `/approvals/${a.approvalId}` }]
                : []),
              ...(!a.reconciled && (a.state === "posted" || a.state === "rejected")
                ? [
                    {
                      label: isFinance ? "Reconcile" : "Reconcile (not permitted)",
                      onSelect: () => reconcile(a),
                    },
                  ]
                : []),
            ]}
            rowTone={(a) => (a.state === "proposed" ? "warning" : undefined)}
            stateLabel="adjustments"
            empty={{ title: "No adjustments", body: "None proposed." }}
          />
        </Panel>
      ) : null}

      {seesPlans ? (
        <>
          <Panel aria-labelledby="plans-t" className="panel-flush">
            <PanelHeader
              id="plans-t"
              title="Plan definitions"
              description="Working hypotheses (row 31, class B). No price is recorded."
            />
            <DataGrid
              caption="Plans"
              rows={s.plans}
              columns={planColumns}
              rowKey={(p) => p.id}
              stateLabel="plans"
              empty={{ title: "No plans", body: "No plan is defined." }}
            />
          </Panel>
          <Panel aria-labelledby="subs-t" className="panel-flush">
            <PanelHeader
              id="subs-t"
              title="Subscriptions"
              description="Server-authoritative entitlements arrive with 14C; these are fixtures."
              actions={<SyntheticTag />}
            />
            <DataGrid
              caption="Subscriptions"
              rows={SUBSCRIPTIONS}
              columns={subColumns}
              rowKey={(x) => x.org}
              searchText={(x) => `${orgName(s, x.org)} ${x.plan}`}
              searchPlaceholder="Search subscriptions"
              stateLabel="subscriptions"
              empty={{ title: "No subscriptions", body: "No organization holds a subscription." }}
            />
          </Panel>
        </>
      ) : null}

      {seesPlans || seesAdjustments ? (
        <Panel aria-labelledby="inv-t" className="panel-flush">
          <PanelHeader
            id="inv-t"
            title="Invoices"
            description={`Synthetic, in ${TEST_CURRENCY}. A failed payment never removes access by itself; grace and recovery come from 14C.`}
            actions={<SyntheticTag />}
          />
          <DataGrid
            caption="Invoices"
            rows={INVOICES}
            columns={invColumns}
            rowKey={(i) => i.id}
            searchText={(i) => `${i.id} ${orgName(s, i.org)} ${i.period}`}
            searchPlaceholder="Search invoices"
            filters={[
              {
                id: "state",
                label: "State",
                options: Array.from(new Set(INVOICES.map((i) => i.state))).map((v) => ({
                  value: v,
                  label: v.replace(/_/g, " "),
                })),
                test: (i, v) => i.state === v,
              },
              {
                id: "period",
                label: "Period",
                options: Array.from(new Set(INVOICES.map((i) => i.period))).map((v) => ({
                  value: v,
                  label: v,
                })),
                test: (i, v) => i.period === v,
              },
            ]}
            rowTone={(i) => (i.state === "payment_failed" ? "danger" : undefined)}
            stateLabel="invoices"
            empty={{ title: "No invoices", body: "Nothing was invoiced." }}
          />
        </Panel>
      ) : null}

      {!seesLedger && seesAdjustments ? (
        <Alert tone="info" title="Ledger not shown">
          Your role proposes adjustments for customer cases but holds no permission on the cost
          ledger (row 34).
        </Alert>
      ) : null}
      {dlg.element}
    </div>
  );
}
