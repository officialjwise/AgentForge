"use client";

import { CreditCard, Printer, Receipt } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Alert, Badge, Button, DataTable, Dialog, EmptyState, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { formatDate } from "@/lib/format";
import { useOrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { Entitlement, PlanId } from "@/preview/types";
import { ConfirmDialog, DetailList, FilterSelect, NotInOrg, PageHeader, RouteTabs, Sim, Status, Time } from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { modelLabel } from "./shared";

/** Every amount in the preview is synthetic and has no currency. */
export function sampleAmount(n: number): string {
  return `${n.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (sample)`;
}

function BillingTabs() {
  const ctx = useOrgContext();
  return (
    <RouteTabs label="Usage and billing" tabs={[
      { href: ctx.href("usage"), label: "Usage" },
      { href: ctx.href("billing/subscription"), label: "Subscription" },
      { href: ctx.href("billing/invoices"), label: "Invoices" },
      { href: ctx.href("billing/payment-methods"), label: "Payment methods" },
    ]} />
  );
}

function SyntheticNotice() {
  return <Alert tone="info" title="Synthetic billing">Plans, amounts and invoices are samples without a currency. No payment provider is connected, nothing is charged, and no card data is ever collected here. Commerce arrives in Phase 14C through a provider-hosted checkout.</Alert>;
}

/* Usage ------------------------------------------------------------------------------------- */

function Meter({ e }: { e: Entitlement }) {
  const pct = e.limit && e.used !== null ? Math.min(100, Math.round((e.used / e.limit) * 100)) : null;
  return (
    <li className="meter" data-state={e.state}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="font-medium">{e.label}</span>
        <Status value={e.state} label={e.state === "near_limit" ? "Near limit" : e.state === "not_included" ? "Not in plan" : e.state === "unknown" ? "Unknown" : e.state === "exceeded" ? "Over limit" : "Within limit"} />
      </div>
      {e.limit !== null && e.used !== null ? (
        <>
          <div className="meter-track" role="meter" aria-label={e.label} aria-valuemin={0} aria-valuemax={e.limit} aria-valuenow={Math.min(e.used, e.limit)} aria-valuetext={`${e.used.toLocaleString("en")} of ${e.limit.toLocaleString("en")} ${e.unit}`}>
            <span className="meter-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs muted">{e.used.toLocaleString("en")} of {e.limit.toLocaleString("en")} {e.unit}{e.state === "exceeded" ? `, ${(e.used - e.limit).toLocaleString("en")} over` : ""}</span>
        </>
      ) : (
        <span className="text-xs muted">{e.state === "not_included" ? "Not part of the current plan." : "No measurement reported, so usage is unknown (not zero)."}</span>
      )}
    </li>
  );
}

export function Usage({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const router = useRouter();
  const search = useSearchParams();
  const periods = Array.from(new Set(ctx.scoped.usage.map((u) => u.period))).sort().reverse();
  const period = periods.find((p) => p === search.get("period")) ?? periods[0];
  const rows = ctx.scoped.usage.filter((u) => u.period === period);
  const byProject = Object.values(rows.reduce<Record<string, { projectId: string; inT: number; outT: number; min: number; amt: number }>>((acc, r) => {
    const a = (acc[r.projectId] ??= { projectId: r.projectId, inT: 0, outT: 0, min: 0, amt: 0 });
    a.inT += r.inputTokens; a.outT += r.outputTokens; a.min += r.computeMinutes; a.amt += r.sampleAmount;
    return acc;
  }, {})).sort((a, b) => b.amt - a.amt);
  const byModel = Object.entries(rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.model]: (acc[r.model] ?? 0) + r.inputTokens + r.outputTokens }), {}));
  const total = rows.reduce((s, r) => s + r.sampleAmount, 0);
  const fmtM = (n: number) => `${(n / 1_000_000).toLocaleString("en", { maximumFractionDigits: 2 })} M`;
  return (
    <div className="stack">
      <PageHeader title="Usage" lede="Model tokens and managed compute, per project and per model." entry={entryById(entryId)} />
      <BillingTabs />
      <SyntheticNotice />
      <Panel>
        <PanelHeader title="Limits this month" description="From the plan's entitlements. The server enforces them; the browser only shows them." />
        {ctx.scoped.entitlements.length ? <ul className="meter-list">{ctx.scoped.entitlements.map((e) => <Meter key={e.key} e={e} />)}</ul> : <PanelBody><p className="muted">No limits reported.</p></PanelBody>}
      </Panel>
      {periods.length === 0 ? (
        <Panel><PanelBody><EmptyState icon={<Receipt size={22} />} title="No usage yet">Usage appears after the first task runs.</EmptyState></PanelBody></Panel>
      ) : (
        <Panel>
          <PanelHeader title={`Usage in ${period}`} description={`Total ${sampleAmount(total)}`} actions={<FilterSelect label="Period" value={period!} onChange={(v) => router.replace(ctx.href(`usage?period=${v}`), { scroll: false })} options={periods.map((p) => ({ value: p, label: p }))} />} />
          <DataTable caption={`Usage by project in ${period}`}>
            <thead><tr><th scope="col">Project</th><th scope="col" className="num">Input tokens</th><th scope="col" className="num">Output tokens</th><th scope="col" className="num">Compute minutes</th><th scope="col" className="num">Amount</th></tr></thead>
            <tbody>
              {byProject.map((r) => {
                const p = ctx.scoped.projects.find((x) => x.id === r.projectId);
                return <tr key={r.projectId}><th scope="row" className="break-anywhere">{p ? <Link href={ctx.href(`projects/${p.slug}`)}>{p.name}</Link> : r.projectId}</th><td className="num">{fmtM(r.inT)}</td><td className="num">{fmtM(r.outT)}</td><td className="num">{r.min.toLocaleString("en")}</td><td className="num">{sampleAmount(r.amt)}</td></tr>;
              })}
            </tbody>
          </DataTable>
          <PanelBody>
            <h3 className="af-panel-title" style={{ fontSize: "0.875rem" }}>Tokens by model profile</h3>
            <ul className="bar-list">
              {byModel.map(([m, n]) => {
                const max = Math.max(...byModel.map(([, x]) => x));
                return <li key={m}><span className="text-sm">{modelLabel(m)}</span><span className="bar-track" aria-hidden="true"><span className="bar-fill" style={{ width: `${Math.round((n / max) * 100)}%` }} /></span><span className="text-xs muted">{fmtM(n)} tokens</span></li>;
              })}
            </ul>
          </PanelBody>
        </Panel>
      )}
    </div>
  );
}

/* Subscription ------------------------------------------------------------------------------ */

export function Subscription({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const sub = ctx.scoped.subscription;
  const [confirm, setConfirm] = useState(false);
  const plan = ctx.data.plans.find((p) => p.id === sub?.planId);
  const pending = sub?.pendingChange ? ctx.data.plans.find((p) => p.id === sub.pendingChange!.planId) : null;
  const seats = ctx.scoped.entitlements.find((e) => e.key === "seats");
  return (
    <div className="stack">
      <PageHeader title="Subscription" lede="Your plan, its renewal and any scheduled change." entry={entryById(entryId)}
        actions={ctx.can("billing.manage") && sub ? <Link href={ctx.href("billing/subscription/change")} className="af-btn" data-variant="primary">Change plan</Link> : null} />
      <BillingTabs />
      <SyntheticNotice />
      {!sub || !plan ? (
        <Panel><PanelBody><p className="muted">No subscription is recorded for this organization.</p></PanelBody></Panel>
      ) : (
        <>
          {sub.status === "past_due" ? <Alert tone="danger" title="Payment past due">The last renewal was not paid. In the product, paid features continue during a grace period, then pause; nothing is deleted. Update the payment method to recover.</Alert> : null}
          {pending ? (
            <Alert tone="info" title={`Changing to ${pending.name} on ${formatDate(sub.pendingChange!.effectiveAt)}`} actions={ctx.can("billing.manage") ? <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>Withdraw change</Button> : undefined}>
              The change takes effect at the next renewal. Until then you keep {plan.name}. <Sim>Simulated</Sim>
            </Alert>
          ) : null}
          <div className="split">
            <Panel>
              <PanelHeader title={`${plan.name} plan`} description={plan.summary} actions={<Status value={sub.status} label={sub.status === "past_due" ? "Past due" : undefined} />} />
              <PanelBody>
                <DetailList items={[
                  { term: "Price", value: plan.samplePrice },
                  { term: "Seats", value: seats?.used !== null && seats?.used !== undefined ? `${seats.used} of ${sub.seatsIncluded} used` : `${sub.seatsIncluded} included` },
                  { term: sub.status === "past_due" ? "Renewal was due" : "Renews", value: <Time iso={sub.renewsAt} now={ctx.data.now} /> },
                ]} />
              </PanelBody>
            </Panel>
            <Panel>
              <PanelHeader title="Included" />
              <PanelBody><ul className="bullets">{plan.features.map((f) => <li key={f}>{f}</li>)}</ul></PanelBody>
            </Panel>
          </div>
          {!ctx.can("billing.manage") ? <p className="text-sm muted">Only owners and billing managers can change the plan.</p> : null}
        </>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Withdraw the scheduled change?" confirmLabel="Withdraw (simulated)" onConfirm={() => ctx.org && store.cancelPlanChange(ctx.org.id)}>
        <p>You stay on your current plan at renewal.</p>
      </ConfirmDialog>
    </div>
  );
}

const PLAN_ORDER: PlanId[] = ["free", "pro", "teams", "enterprise"];

export function PlanChange() {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const sub = ctx.scoped.subscription;
  const [choice, setChoice] = useState<PlanId | null>(null);
  const [review, setReview] = useState(false);
  if (!ctx.can("billing.manage")) {
    return (
      <div className="stack">
        <PageHeader title="Change plan" />
        <Alert tone="warning" title="You can't change the plan">Only owners and billing managers can. <Link href={ctx.href("billing/subscription")}>Back to subscription</Link></Alert>
      </div>
    );
  }
  if (!sub) return <NotInOrg kind="Subscription" back="billing/subscription" backLabel="Subscription" />;
  const current = sub.planId;
  const target = ctx.data.plans.find((p) => p.id === choice);
  const downgrade = choice ? PLAN_ORDER.indexOf(choice) < PLAN_ORDER.indexOf(current) : false;
  const seats = ctx.scoped.entitlements.find((e) => e.key === "seats")?.used ?? 0;
  const seatLimit = choice === "free" ? 1 : choice === "pro" ? 3 : choice === "teams" ? 50 : Infinity;
  const overSeats = downgrade && seats > seatLimit;

  return (
    <div className="stack" style={{ maxWidth: "64rem" }}>
      <PageHeader title="Change plan" lede="Compare plans, then review the change. Changes take effect at the next renewal." />
      <SyntheticNotice />
      <fieldset className="plan-grid">
        <legend className="af-sr-only">Plans</legend>
        {ctx.data.plans.map((p) => (
          <label key={p.id} className="af-panel plan-card" data-current={p.id === current || undefined} data-selected={p.id === choice || undefined}>
            <input type="radio" name="plan" value={p.id} checked={choice === p.id} disabled={p.id === current} onChange={() => { setChoice(p.id); setReview(false); }} className="af-sr-only" />
            <span className="card-head"><span className="card-title">{p.name}</span>{p.id === current ? <Badge tone="accent">Current</Badge> : null}</span>
            <span className="text-sm">{p.samplePrice}</span>
            <span className="text-sm muted">{p.summary} {p.seats}.</span>
            <ul className="bullets text-sm">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
          </label>
        ))}
      </fieldset>
      {target ? (
        <Panel>
          <PanelHeader title={`Review: ${ctx.data.plans.find((p) => p.id === current)?.name} → ${target.name}`} />
          <PanelBody>
            <div className="stack" style={{ gap: "0.75rem" }}>
              <DetailList items={[
                { term: "Takes effect", value: formatDate(sub.renewsAt) },
                { term: "New price", value: target.samplePrice },
                { term: "Proration", value: "Not calculated in the preview. The billing service computes it in Phase 14C." },
              ]} />
              {target.id === "enterprise" ? <Alert tone="info" title="Enterprise is arranged with sales">The product routes this to a contact request; there is no self-serve checkout for Enterprise.</Alert> : null}
              {overSeats ? <Alert tone="warning" title="More members than the new plan allows">{seats} people are members; {target.name} allows {seatLimit}. Remove members before the renewal, or the change will not apply.</Alert> : null}
              {downgrade ? <Alert tone="warning" title="Features you would lose">{ctx.data.plans.find((p) => p.id === current)?.features.filter((f) => !target.features.includes(f)).join("; ") || "None"}</Alert> : null}
            </div>
          </PanelBody>
          <div className="form-actions">
            <Sim>No payment is taken</Sim><span style={{ flex: 1 }} />
            <Link className="af-btn" data-variant="ghost" href={ctx.href("billing/subscription")}>Cancel</Link>
            <Button variant="primary" disabled={target.id === "enterprise" || overSeats} onClick={() => setReview(true)}>Schedule change</Button>
          </div>
        </Panel>
      ) : <p className="text-sm muted">Choose a plan above to review the change.</p>}
      <ConfirmDialog open={review} onClose={() => setReview(false)} title={`Schedule the change to ${target?.name}?`} confirmLabel="Schedule (simulated)" onConfirm={() => { if (choice && ctx.org) { store.schedulePlanChange(ctx.org.id, choice); router.push(ctx.href("billing/subscription")); } }}>
        <p>Recorded in this preview only. In the product, entitlements change only after the provider’s signed confirmation reaches the server, never from a browser redirect.</p>
      </ConfirmDialog>
    </div>
  );
}

/* Invoices ---------------------------------------------------------------------------------- */

export function Invoices({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const all = [...ctx.scoped.invoices].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  return (
    <div className="stack">
      <PageHeader title="Invoices" lede="Each invoice lists what was billed for its period." entry={entryById(entryId)} />
      <BillingTabs />
      <SyntheticNotice />
      {all.length === 0 ? <Panel><PanelBody><EmptyState icon={<Receipt size={22} />} title="No invoices yet">The first invoice is issued at the end of the first paid period.</EmptyState></PanelBody></Panel> : (
        <Panel>
          <DataTable caption="Invoices">
            <thead><tr><th scope="col">Number</th><th scope="col">Period</th><th scope="col">Status</th><th scope="col" className="num">Total</th></tr></thead>
            <tbody>
              {all.map((i) => (
                <tr key={i.id}>
                  <th scope="row"><Link className="af-mono" href={ctx.href(`billing/invoices/${i.id}`)}>{i.number}</Link></th>
                  <td>{formatDate(i.periodStart).split(",")[0]} – {formatDate(i.periodEnd).split(",")[0]}</td>
                  <td><Status value={i.status} /></td>
                  <td className="num">{sampleAmount(i.lines.reduce((s, l) => s + l.sampleAmount, 0))}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      )}
    </div>
  );
}

export function InvoiceDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const inv = ctx.scoped.invoices.find((i) => i.id === params.invoice);
  if (!inv) return <NotInOrg kind="Invoice" back="billing/invoices" backLabel="All invoices" />;
  const total = inv.lines.reduce((s, l) => s + l.sampleAmount, 0);
  const pm = ctx.scoped.paymentMethods.find((p) => p.id === inv.paymentMethodId);
  return (
    <div className="stack" style={{ maxWidth: "52rem" }}>
      <PageHeader title={<span className="af-mono">{inv.number}</span>} lede={`${ctx.org?.name} · issued ${formatDate(inv.issuedAt)}`}
        actions={<Button variant="secondary" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> Print</Button>} />
      <Alert tone="info" title="Sample invoice">Not a tax document. Real invoices are issued by the payment provider in Phase 14C.</Alert>
      <Panel>
        <PanelHeader title="Summary" actions={<Status value={inv.status} />} />
        <PanelBody>
          <DetailList items={[
            { term: "Period", value: `${formatDate(inv.periodStart)} – ${formatDate(inv.periodEnd)}` },
            { term: "Paid with", value: pm ? `${pm.label} ending ${pm.last4}` : inv.status === "void" ? "Voided, not paid" : "Not paid yet" },
            { term: "Total", value: <strong>{sampleAmount(total)}</strong> },
          ]} />
        </PanelBody>
        <DataTable caption="Invoice lines">
          <thead><tr><th scope="col">Description</th><th scope="col" className="num">Quantity</th><th scope="col" className="num">Amount</th></tr></thead>
          <tbody>
            {inv.lines.map((l, i) => <tr key={i}><th scope="row">{l.description}</th><td className="num">{l.quantity.toLocaleString("en")} {l.unit}</td><td className="num">{sampleAmount(l.sampleAmount)}</td></tr>)}
            <tr><th scope="row">Total</th><td /><td className="num"><strong>{sampleAmount(total)}</strong></td></tr>
          </tbody>
        </DataTable>
      </Panel>
    </div>
  );
}

/* Payment methods --------------------------------------------------------------------------- */

export function PaymentMethods({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const [remove, setRemove] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const manage = ctx.can("billing.manage");
  const all = ctx.scoped.paymentMethods;
  return (
    <div className="stack" style={{ maxWidth: "56rem" }}>
      <PageHeader title="Payment methods" lede="Masked card details. Full numbers never reach AgentForge." entry={entryById(entryId)}
        actions={manage ? <Button variant="primary" onClick={() => setAdding(true)}><CreditCard size={16} aria-hidden="true" /> Add payment method</Button> : null} />
      <BillingTabs />
      <SyntheticNotice />
      {all.length === 0 ? <Panel><PanelBody><EmptyState icon={<CreditCard size={22} />} title="No payment method">A payment method is needed only for paid plans.</EmptyState></PanelBody></Panel> : (
        <Panel>
          <ul className="row-list">
            {all.map((p) => (
              <li key={p.id} className="list-row">
                <div className="flex items-center gap-3 min-w-0">
                  <CreditCard size={20} aria-hidden="true" className="subtle" />
                  <div className="min-w-0">
                    <span className="font-medium">{p.label} <span className="af-mono">•••• {p.last4}</span></span>
                    <div className="meta-line"><span>expires {p.expires}</span>{p.isDefault ? <Badge tone="accent">Default</Badge> : null}</div>
                  </div>
                </div>
                {manage ? (
                  <div className="list-aside flex flex-wrap gap-2 justify-end">
                    {!p.isDefault ? <Button size="sm" variant="secondary" onClick={() => store.setDefaultPaymentMethod(p.id)}>Make default<span className="af-sr-only"> (card ending {p.last4})</span></Button> : null}
                    {!p.isDefault ? <Button size="sm" variant="ghost" onClick={() => setRemove(p.id)}>Remove<span className="af-sr-only"> card ending {p.last4}</span></Button> : <span className="text-xs subtle">Make another card default to remove this one</span>}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {!manage ? <p className="text-sm muted">Only owners and billing managers can change payment methods.</p> : null}
      <ConfirmDialog open={remove !== null} onClose={() => setRemove(null)} title="Remove this payment method?" confirmLabel="Remove (simulated)" danger onConfirm={() => remove && store.removePaymentMethod(remove)}>
        <p>Open invoices are not paid with it after removal.</p>
      </ConfirmDialog>
      <Dialog open={adding} onClose={() => setAdding(false)} titleId="add-pm-title" actions={<Button variant="primary" onClick={() => setAdding(false)}>Understood</Button>}>
        <h2 id="add-pm-title" className="af-panel-title">Cards are added on the provider’s page</h2>
        <div className="dialog-content">
          <p>To keep card numbers away from AgentForge, the product sends you to the payment provider’s hosted page to add a card. Only a masked reference comes back.</p>
          <p>No provider is connected in this preview, so there is no form to fill in and nothing is collected.</p>
        </div>
      </Dialog>
    </div>
  );
}
