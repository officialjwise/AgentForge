"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Alert, DataTable, EmptyState, Panel, PanelBody, PanelHeader, SegmentedControl, SelectField } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { cellNote, verbsFor } from "@/domain/matrix";
import type { RoleId } from "@/domain/roles";
import { formatAmount } from "@/lib/format";
import { actions, actorOf, INVOICES, PERIODS, SUBSCRIPTIONS, TEST_CURRENCY, usePreviewState, type Outcome, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { Figure, Freshness, OutcomeAlert, PageHeader, ServiceNotice, StateBadge, StateGate, UnavailableReason } from "../../ui/kit";
import { orgName } from "../common";

const AMOUNT = /^\d{1,6}(\.\d{1,2})?$/;

function costScope(roles: readonly RoleId[]): "all" | "infra" | "model" | "both" | "none" {
  if (!verbsFor(roles, 34).has("R")) return "none";
  const full = roles.some((r) => verbsFor([r], 34).has("R") && cellNote(34, r) !== "own_domain_cost");
  if (full) return "all";
  const infra = roles.includes("infra_admin");
  const model = roles.includes("ai_ops_admin");
  return infra && model ? "both" : infra ? "infra" : "model";
}

function Ledger({ s }: { s: PreviewState }) {
  const me = actorOf(s);
  const [period, setPeriod] = useState(PERIODS[PERIODS.length - 1]!.period);
  const scope = costScope(me.roles);
  const p = PERIODS.find((x) => x.period === period) ?? PERIODS[0]!;
  const cost = p.infraCost + p.modelCost + p.otherCost;
  const margin = p.revenue - cost;
  return (
    <Panel aria-labelledby="ledger-t">
      <PanelHeader
        id="ledger-t"
        title={scope === "all" ? "Revenue, cost and margin" : "Your domain's cost"}
        description={scope === "all" ? "Matrix row 34. Synthetic ledger in the ISO 4217 test currency." : "Matrix row 34, note ³: your role reads the cost of its own domain only. Revenue and margin are not shown."}
        actions={
          <div className="toolbar">
            <SegmentedControl name="period" legend="Period" value={period} options={PERIODS.map((x) => ({ value: x.period, label: x.period }))} onChange={setPeriod} />
            <SelectField label="Currency" value={TEST_CURRENCY} onChange={() => undefined} hint="Real currencies are an owner decision">
              <option value={TEST_CURRENCY}>{TEST_CURRENCY} (test code)</option>
            </SelectField>
          </div>
        }
      />
      <StateGate label="the ledger" emptyTitle="No ledger entries for this period" emptyBody="Nothing was recorded; this is distinct from a zero total.">
        <div className="figures">
          {scope === "all" ? (
            <>
              <Figure label="Revenue" value={formatAmount(p.revenue)} note={`period ${p.period}`} />
              <Figure label="Infrastructure cost" value={formatAmount(p.infraCost)} />
              <Figure label="Model cost" value={formatAmount(p.modelCost)} />
              <Figure label="Other cost" value={formatAmount(p.otherCost)} />
              <Figure label="Margin" value={formatAmount(margin)} note={`${((margin / p.revenue) * 100).toFixed(1)} % of revenue`} />
            </>
          ) : null}
          {scope === "infra" || scope === "both" ? <Figure label="Infrastructure cost" value={formatAmount(p.infraCost)} note={`period ${p.period}`} /> : null}
          {scope === "model" || scope === "both" ? <Figure label="Model cost" value={formatAmount(p.modelCost)} note={`period ${p.period}`} /> : null}
        </div>
        <PanelBody>
          <Freshness window={`calendar month ${p.period}, UTC`} />
        </PanelBody>
      </StateGate>
    </Panel>
  );
}

export function FinanceScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  if (!s) return null;
  const me = actorOf(s);
  const seesPlans = verbsFor(me.roles, 31).size > 0;
  const seesLedger = costScope(me.roles) !== "none";
  const seesAdjustments = verbsFor(me.roles, 33).size > 0;
  const isFinance = me.roles.includes("finance_admin");
  const propose = decideInitiate(me, 33);
  const orgOptions = s.orgs.map((o) => ({ value: o.id, label: o.name }));

  const openProposal = () =>
    dlg.open({
      title: "Propose a credit or refund",
      cls: "B or C²",
      row: 33,
      summary: <p>Thresholds are open (OD-21), so every adjustment is at least class B and needs a second approver. Amounts are synthetic, in {TEST_CURRENCY}.</p>,
      fields: [
        { name: "org", label: "Organization", type: "select", options: orgOptions, initial: orgOptions[0]?.value },
        { name: "kind", label: "Type", type: "select", options: [{ value: "credit", label: "Credit" }, { value: "refund", label: "Refund" }], initial: "credit" },
        { name: "amount", label: `Amount (${TEST_CURRENCY})`, type: "text", mono: true, hint: "Up to 6 digits and 2 decimals", validate: (v) => (!AMOUNT.test(v.trim()) ? "Enter an amount such as 120.00." : Number(v) <= 0 ? "The amount must be more than zero." : undefined) },
      ],
      confirmLabel: "Propose adjustment",
      run: (reason, v) => actions.proposeAdjustment(v.org ?? "", (v.kind as "credit" | "refund") ?? "credit", Number(v.amount).toFixed(2), reason),
    });

  return (
    <div className="stack">
      <PageHeader
        panelId="finance"
        title="Finance"
        lede="Plans, subscriptions, invoices, adjustments and the cost ledger. Prices are not recorded: they are owner and legal decisions."
        actions={
          seesAdjustments ? (
            <GuardedButton size="md" variant="primary" decision={propose} attempt={() => actions.attempt("Propose an adjustment", 33, "adjustment")} onAllowed={openProposal}>
              <Plus size={16} aria-hidden="true" /> Propose adjustment
            </GuardedButton>
          ) : undefined
        }
      />
      <ServiceNotice panelId="finance" />

      {seesLedger ? <Ledger s={s} /> : null}

      {seesAdjustments ? (
        <Panel aria-labelledby="adj-t">
          <PanelHeader id="adj-t" title="Adjustments" description="Proposed → approved or rejected → posted → reconciled. Reconciliation is the Finance Administrator's." />
          {!isFinance ? <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}><UnavailableReason id="rec-why">Only a Finance Administrator reconciles adjustments against the ledger.</UnavailableReason></div> : null}
          {s.adjustments.length === 0 ? (
            <EmptyState title="No adjustments" headingLevel={3}>None proposed.</EmptyState>
          ) : (
            <DataTable caption="Adjustments">
              <thead>
                <tr>
                  <th scope="col">Adjustment</th>
                  <th scope="col">Organization</th>
                  <th scope="col">Amount</th>
                  <th scope="col">State</th>
                  <th scope="col">Reconciled</th>
                  <th scope="col"><span className="af-sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {[...s.adjustments].reverse().map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{a.id}{a.approvalId ? <Link href={`/approvals/${a.approvalId}`} className="block" style={{ fontSize: "var(--af-text-xs)" }}>{a.approvalId}</Link> : null}</td>
                    <td>{orgName(s, a.org)}</td>
                    <td className="tabular" style={{ whiteSpace: "nowrap" }}>{a.kind} · {formatAmount(a.amount)}</td>
                    <td><StateBadge state={a.state} /></td>
                    <td>{a.reconciled ? <StateBadge state="verified" /> : <span className="subtle">not yet</span>}</td>
                    <td>
                      {!a.reconciled && (a.state === "posted" || a.state === "rejected") ? (
                        <GuardedButton
                          showReason={false}
                          decision={isFinance ? { ok: true, code: "allowed", message: "" } : { ok: false, code: "role_not_permitted", message: "Only a Finance Administrator reconciles." }}
                          attempt={() => actions.reconcileAdjustment(a.id)}
                          onAllowed={() => setOutcome(actions.reconcileAdjustment(a.id))}
                        >
                          Reconcile
                        </GuardedButton>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          {outcome ? <div style={{ padding: "var(--af-space-3) var(--af-panel-padding)" }}><OutcomeAlert outcome={outcome} /></div> : null}
        </Panel>
      ) : null}

      {seesPlans ? (
        <div className="split" data-even="true">
          <Panel aria-labelledby="plans-t">
            <PanelHeader id="plans-t" title="Plan definitions" description="Working hypotheses (row 31, class B). No price is recorded." />
            <DataTable caption="Plans">
              <thead>
                <tr>
                  <th scope="col">Plan</th>
                  <th scope="col">Revision</th>
                  <th scope="col">Price</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {s.plans.map((p) => {
                  const pending = s.approvals.find((a) => a.kind === "plan_definition" && a.ref?.planId === p.id && (a.state === "proposed" || a.state === "cooling_off"));
                  return (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="tabular">{p.revision}</td>
                      <td className="subtle">Not recorded</td>
                      <td>{pending ? <Link href={`/approvals/${pending.id}`}><StateBadge state="in_review" /> <span className="mono">{pending.id}</span></Link> : <StateBadge state={p.status} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </Panel>
          <Panel aria-labelledby="subs-t">
            <PanelHeader id="subs-t" title="Subscriptions" description="Server-authoritative entitlements arrive with 14C; these are fixtures." />
            <DataTable caption="Subscriptions">
              <thead>
                <tr>
                  <th scope="col">Organization</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Seats</th>
                  <th scope="col">State</th>
                  <th scope="col">Renews</th>
                </tr>
              </thead>
              <tbody>
                {SUBSCRIPTIONS.map((x) => (
                  <tr key={x.org}>
                    <td>{orgName(s, x.org)}</td>
                    <td>{x.plan}</td>
                    <td className="tabular">{x.seats}</td>
                    <td><StateBadge state={x.state} /></td>
                    <td className="tabular" style={{ whiteSpace: "nowrap" }}>{x.renews}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </Panel>
        </div>
      ) : null}

      {seesPlans || seesAdjustments ? (
        <Panel aria-labelledby="inv-t">
          <PanelHeader id="inv-t" title="Invoices" description={`Synthetic, in ${TEST_CURRENCY}. A failed payment never removes access by itself; grace and recovery come from 14C.`} />
          <DataTable caption="Invoices">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Organization</th>
                <th scope="col">Period</th>
                <th scope="col">Amount</th>
                <th scope="col">State</th>
              </tr>
            </thead>
            <tbody>
              {INVOICES.map((i) => (
                <tr key={i.id}>
                  <td className="mono">{i.id}</td>
                  <td>{orgName(s, i.org)}</td>
                  <td className="tabular">{i.period}</td>
                  <td className="tabular" style={{ whiteSpace: "nowrap" }}>{formatAmount(i.amount)}</td>
                  <td><StateBadge state={i.state} /></td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      ) : null}

      {!seesLedger && seesAdjustments ? (
        <Alert tone="info" title="Ledger not shown">
          Your role proposes adjustments for customer cases but holds no permission on the cost ledger (row 34).
        </Alert>
      ) : null}
      {dlg.element}
    </div>
  );
}

