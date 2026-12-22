"use client";

import { ChevronRight, CreditCard, Printer } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Alert, Badge, Button } from "@agentforge/ui/react";
import { formatDate } from "@/lib/format";
import { useOrgContext } from "@/preview/context";
import { useStore } from "@/preview/store";
import type { Entitlement, PlanId } from "@/preview/types";
import { FilterSelect, Status, Time } from "@/components/workspace/ui";
import { modelLabel } from "@/components/screens/shared";
import { InlineConfirm } from "../InlineConfirm";
import { BackLink, Row, ScopeLine, SettingsGroup, SettingsLink } from "../common";
import { describeEntitlement, seatCheck } from "../entitlement-display";
import { useSettingsNav } from "../settings-context";
import { NotFoundHere } from "./workspace";

/** Every amount in the preview is synthetic and has no currency. */
export function sampleAmount(n: number): string {
  return n.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function SampleNote() {
  return (
    <p className="sd-note">
      Sample figures without a currency. No payment provider is connected, nothing is charged and no
      card details are collected here.
    </p>
  );
}

const fmt = (n: number) => n.toLocaleString("en");

/* Usage -------------------------------------------------------------------------------------- */

function MeterRow({ e, now }: { e: Entitlement; now: string }) {
  const v = describeEntitlement(e);
  return (
    <li className="meter-row" data-state={e.state}>
      <span className="meter-label">{e.label}</span>
      <span className="meter-bar">
        {v.meter ? (
          <span
            className="meter-track"
            role="meter"
            aria-label={e.label}
            aria-valuemin={0}
            aria-valuemax={v.meter.max}
            aria-valuenow={v.meter.value}
            aria-valuetext={v.meter.text}
          >
            <span
              className="meter-fill"
              style={{
                width: `${Math.min(100, Math.round((v.meter.value / v.meter.max) * 100))}%`,
              }}
            />
          </span>
        ) : (
          // No measurement against a limit: no bar is drawn, so nothing reads as an empty (zero) meter.
          <span className="meter-track" data-empty aria-hidden="true" />
        )}
      </span>
      <span className="meter-value tabular">
        {v.meter ? (
          <>
            {fmt(e.used!)}{" "}
            <span className="subtle">
              / {fmt(e.limit!)} {e.unit}
            </span>
            {v.over ? <span className="tone-danger"> · {fmt(v.over)} over</span> : null}
          </>
        ) : (
          <span className="subtle">
            {v.value}
            {v.note ? `. ${v.note}` : ""}
          </span>
        )}
      </span>
      <span className="meter-reset">
        {e.resetsAt ? (
          <>
            Resets <Time iso={e.resetsAt} now={now} />
          </>
        ) : null}
      </span>
      <span className="meter-state">
        <Status value={v.status.value} label={v.status.label} />
      </span>
    </li>
  );
}

export function UsagePanel() {
  const ctx = useOrgContext();
  const ents = ctx.scoped.entitlements;
  const metered = ents.filter((e) => e.kind === "metered");
  const others = ents.filter((e) => e.kind !== "metered");
  const periods = Array.from(new Set(ctx.scoped.usage.map((u) => u.period)))
    .sort()
    .reverse();
  const [period, setPeriod] = useState(periods[0] ?? "");
  const [by, setBy] = useState<"project" | "model">("project");
  const rows = ctx.scoped.usage.filter((u) => u.period === period);
  const groups = Object.values(
    rows.reduce<Record<string, { id: string; tokens: number; min: number; amt: number }>>(
      (acc, r) => {
        const id = by === "project" ? r.projectId : r.model;
        const a = (acc[id] ??= { id, tokens: 0, min: 0, amt: 0 });
        a.tokens += r.inputTokens + r.outputTokens;
        a.min += r.computeMinutes;
        a.amt += r.sampleAmount;
        return acc;
      },
      {},
    ),
  ).sort((a, b) => b.amt - a.amt);
  const total = rows.reduce((s, r) => s + r.sampleAmount, 0);
  const fmtM = (n: number) =>
    `${(n / 1_000_000).toLocaleString("en", { maximumFractionDigits: 2 })} M`;
  const overages = metered.filter((e) => e.state === "exceeded");

  return (
    <>
      <ScopeLine scope="organization" />
      <SampleNote />
      {overages.length ? (
        <Alert
          tone="warning"
          title={`${overages.map((e) => e.label).join(", ")} over the plan limit`}
        >
          Work continues; usage over the limit is billed as overage at renewal. The server enforces
          hard spending limits, not the browser.
        </Alert>
      ) : null}
      <SettingsGroup
        id="limits"
        title="This period"
        description="Measured usage against the plan's limits. The server enforces them; this view only shows them."
      >
        {metered.length ? (
          <ul className="meter-list">
            {metered.map((e) => (
              <MeterRow key={e.key} e={e} now={ctx.data.now} />
            ))}
          </ul>
        ) : (
          <p className="sd-empty">No metered limits reported.</p>
        )}
      </SettingsGroup>
      <SettingsGroup
        id="entitlements"
        title="Included in your plan"
        description="Allowances and features, separate from metered usage."
      >
        {others.map((e) => {
          const v = describeEntitlement(e);
          const numeric =
            e.kind !== "feature" &&
            ((e.reading === "measured" && e.used !== null) ||
              (e.limitKind === "limited" && e.limit !== null));
          return (
            <Row
              key={e.key}
              label={e.label}
              hint={e.kind === "feature" ? undefined : (v.note ?? undefined)}
            >
              {e.kind === "feature" ? (
                <Status value={v.status.value} label={v.status.label} />
              ) : (
                <span className={numeric ? "tabular text-sm" : "text-sm subtle"}>{v.value}</span>
              )}
            </Row>
          );
        })}
      </SettingsGroup>
      <SettingsGroup
        id="breakdown"
        title="Breakdown"
        description="Where the usage comes from, on request."
      >
        {periods.length === 0 ? (
          <p className="sd-empty">No usage yet. Usage appears after the first task runs.</p>
        ) : (
          <details className="sd-disclosure">
            <summary>
              Show usage by {by} for {period}{" "}
              <span className="subtle tabular">· total {sampleAmount(total)}</span>
            </summary>
            <div className="sd-toolbar">
              <FilterSelect
                label="Period"
                value={period}
                onChange={setPeriod}
                options={periods.map((p) => ({ value: p, label: p }))}
              />
              <FilterSelect
                label="Group by"
                value={by}
                onChange={setBy}
                options={[
                  { value: "project", label: "Project" },
                  { value: "model", label: "Model profile" },
                ]}
              />
            </div>
            <div className="sd-table-wrap">
              <table className="sd-table">
                <caption className="af-sr-only">
                  Usage by {by} in {period}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{by === "project" ? "Project" : "Model profile"}</th>
                    <th scope="col" className="num">
                      Tokens
                    </th>
                    <th scope="col" className="num">
                      Compute minutes
                    </th>
                    <th scope="col" className="num">
                      Sample amount
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => {
                    const p =
                      by === "project" ? ctx.scoped.projects.find((x) => x.id === g.id) : null;
                    return (
                      <tr key={g.id}>
                        <th scope="row" className="break-anywhere">
                          {by === "model" ? (
                            modelLabel(g.id)
                          ) : p ? (
                            <Link href={ctx.href(`projects/${p.slug}`)}>{p.name}</Link>
                          ) : (
                            g.id
                          )}
                        </th>
                        <td className="num">{fmtM(g.tokens)}</td>
                        <td className="num">{fmt(g.min)}</td>
                        <td className="num">{sampleAmount(g.amt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </SettingsGroup>
    </>
  );
}

/* Billing ------------------------------------------------------------------------------------ */

export function BillingPanel({ item }: { item: readonly string[] }) {
  if (item[0] === "plan-change") return <PlanChange />;
  if (item[0] === "invoice" && item[1]) return <InvoiceDetail id={item[1]} />;
  return (
    <>
      <ScopeLine scope="organization" />
      <SampleNote />
      <SubscriptionGroup />
      <PaymentMethodsGroup />
      <InvoicesGroup />
    </>
  );
}

function SubscriptionGroup() {
  const ctx = useOrgContext();
  const store = useStore();
  const sub = ctx.scoped.subscription;
  const [withdraw, setWithdraw] = useState(false);
  const plan = ctx.data.plans.find((p) => p.id === sub?.planId);
  const pending = sub?.pendingChange
    ? ctx.data.plans.find((p) => p.id === sub.pendingChange!.planId)
    : null;
  const seats = ctx.scoped.entitlements.find((e) => e.key === "seats");
  const manage = ctx.can("billing.manage");
  return (
    <SettingsGroup
      id="subscription"
      title="Plan and renewal"
      actions={
        manage && sub ? (
          <SettingsLink to="billing/plan-change" className="af-btn" data-variant="secondary">
            Change plan
          </SettingsLink>
        ) : undefined
      }
    >
      {!sub || !plan ? (
        <p className="sd-empty">No subscription is recorded for this organization.</p>
      ) : (
        <>
          {sub.status === "past_due" ? (
            <Alert tone="danger" title="Payment past due">
              The last renewal was not paid. Paid features continue during a grace period, then
              pause; nothing is deleted. Update the payment method to recover.
            </Alert>
          ) : null}
          <Row label={`${plan.name} plan`} hint={plan.summary}>
            <Status value={sub.status} label={sub.status === "past_due" ? "Past due" : undefined} />
          </Row>
          <Row label={sub.status === "past_due" ? "Renewal was due" : "Renews"}>
            <span className="text-sm">{formatDate(sub.renewsAt)}</span>
          </Row>
          <Row label="Price">
            <span className="text-sm tabular">{plan.samplePrice}</span>
          </Row>
          <Row label="Seats">
            <span className="text-sm tabular">
              {seats?.reading === "measured" && seats.used !== null
                ? `${seats.used} of ${sub.seatsIncluded} used`
                : `${sub.seatsIncluded} included`}
            </span>
          </Row>
          {pending ? (
            <Row
              label={`Changing to ${pending.name}`}
              hint={`Takes effect ${formatDate(sub.pendingChange!.effectiveAt)}. Until then you keep ${plan.name}.`}
              status="Simulated"
            >
              {manage ? (
                <Button size="sm" variant="secondary" onClick={() => setWithdraw(true)}>
                  Withdraw change
                </Button>
              ) : null}
            </Row>
          ) : null}
          {withdraw ? (
            <InlineConfirm
              title="Withdraw the scheduled change?"
              confirmLabel="Withdraw (simulated)"
              onCancel={() => setWithdraw(false)}
              onConfirm={() => {
                if (ctx.org) store.cancelPlanChange(ctx.org.id);
                setWithdraw(false);
              }}
            >
              You stay on your current plan at renewal.
            </InlineConfirm>
          ) : null}
          <details className="sd-details sd-details-block">
            <summary>What {plan.name} includes</summary>
            <ul className="bullets text-sm">
              {plan.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </details>
          {!manage ? (
            <p className="sd-readonly">Only owners and billing managers change the plan.</p>
          ) : null}
        </>
      )}
    </SettingsGroup>
  );
}

function PlanChange() {
  const ctx = useOrgContext();
  const store = useStore();
  const nav = useSettingsNav();
  const sub = ctx.scoped.subscription;
  const [choice, setChoice] = useState<PlanId | null>(null);
  const [review, setReview] = useState(false);
  if (!ctx.can("billing.manage")) {
    return (
      <>
        <BackLink to="billing.subscription">Billing</BackLink>
        <Alert tone="warning" title="You can't change the plan">
          Only owners and billing managers can.
        </Alert>
      </>
    );
  }
  if (!sub) return <NotFoundHere kind="Subscription" back="billing" backLabel="Billing" />;
  const order = ctx.data.plans.map((p) => p.id);
  const current = sub.planId;
  const currentPlan = ctx.data.plans.find((p) => p.id === current);
  const target = ctx.data.plans.find((p) => p.id === choice);
  const downgrade = choice ? order.indexOf(choice) < order.indexOf(current) : false;
  // Seats in use, only when measured: an unknown count is not taken as zero.
  const seatLimit = target?.seatLimit ?? null;
  const check = seatCheck(
    ctx.scoped.entitlements.find((e) => e.key === "seats"),
    seatLimit,
  );
  const seats = check.used;
  const overSeats = downgrade && check.over;
  const seatsUnchecked = downgrade && check.unchecked;

  return (
    <>
      <BackLink to="billing.subscription">Billing</BackLink>
      <ScopeLine scope="organization" />
      <SampleNote />
      <SettingsGroup
        id="plans"
        title="Change plan"
        description="Compare plans, then review the change. Changes take effect at the next renewal."
      >
        <fieldset className="plan-rows">
          <legend className="af-sr-only">Plans</legend>
          {ctx.data.plans.map((p) => (
            <label
              key={p.id}
              className="plan-row"
              data-current={p.id === current || undefined}
              data-selected={p.id === choice || undefined}
            >
              <input
                type="radio"
                name="plan"
                value={p.id}
                checked={choice === p.id}
                disabled={p.id === current}
                onChange={() => {
                  setChoice(p.id);
                  setReview(false);
                }}
              />
              <span className="min-w-0">
                <span className="sd-row-label">
                  {p.name} {p.id === current ? <Badge tone="accent">Current</Badge> : null}
                </span>
                <span className="sd-row-hint">
                  {p.summary} {p.seats}.
                </span>
              </span>
              <span className="plan-price tabular">{p.samplePrice}</span>
            </label>
          ))}
        </fieldset>
      </SettingsGroup>
      {target ? (
        <SettingsGroup id="review" title={`Review: ${currentPlan?.name} → ${target.name}`}>
          <Row label="Takes effect">{formatDate(sub.renewsAt)}</Row>
          <Row label="New price">
            <span className="tabular">{target.samplePrice}</span>
          </Row>
          <Row label="Proration">Not calculated in this preview.</Row>
          {target.id === "enterprise" ? (
            <Alert tone="info" title="Enterprise is arranged with sales">
              There is no self-serve checkout for Enterprise; it becomes a contact request.
            </Alert>
          ) : null}
          {overSeats ? (
            <Alert tone="warning" title="More members than the new plan allows">
              {seats} people are members; {target.name} allows {seatLimit}. Remove members before
              the renewal, or the change will not apply.
            </Alert>
          ) : null}
          {seatsUnchecked ? (
            <Alert tone="info" title="Seats in use are not reported">
              This preview can&apos;t compare them with the {seatLimit} seats {target.name} allows.
              The server checks the seat count when the change applies.
            </Alert>
          ) : null}
          {downgrade ? (
            <Alert tone="warning" title="Features you would lose">
              {currentPlan?.features.filter((f) => !target.features.includes(f)).join("; ") ||
                "None"}
            </Alert>
          ) : null}
          {review ? (
            <InlineConfirm
              title={`Schedule the change to ${target.name}?`}
              confirmLabel="Schedule (simulated)"
              onCancel={() => setReview(false)}
              onConfirm={() => {
                if (choice && ctx.org) {
                  store.schedulePlanChange(ctx.org.id, choice);
                  nav.open("billing.subscription");
                }
              }}
            >
              Recorded in this preview only. In the product, entitlements change only after the
              payment provider&apos;s signed confirmation reaches the server, never from a browser
              redirect.
            </InlineConfirm>
          ) : (
            <div className="sd-inline-actions">
              <span className="sim-tag">No payment is taken</span>
              <Button variant="ghost" onClick={() => nav.open("billing.subscription")}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={target.id === "enterprise" || overSeats}
                onClick={() => setReview(true)}
              >
                Schedule change
              </Button>
            </div>
          )}
        </SettingsGroup>
      ) : (
        <p className="sd-footnote">Choose a plan above to review the change.</p>
      )}
    </>
  );
}

function PaymentMethodsGroup() {
  const ctx = useOrgContext();
  const store = useStore();
  const [remove, setRemove] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const manage = ctx.can("billing.manage");
  const all = ctx.scoped.paymentMethods;
  return (
    <SettingsGroup
      id="payment-methods"
      title="Payment methods"
      description="Masked sample cards. Full card numbers never reach AgentForge."
      actions={
        manage ? (
          <Button
            size="sm"
            variant="secondary"
            aria-expanded={adding}
            onClick={() => setAdding((v) => !v)}
          >
            <CreditCard size={14} aria-hidden="true" /> Add payment method
          </Button>
        ) : undefined
      }
    >
      {adding ? (
        <div className="sd-callout" role="note">
          <p className="sd-row-label">Cards are added on the payment provider&apos;s own page</p>
          <p className="sd-row-hint">
            To keep card numbers away from AgentForge, the product sends you to the provider&apos;s
            hosted page and only a masked reference comes back. No provider is connected in this
            preview, so there is no form and nothing is collected.
          </p>
          <div>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Close
            </Button>
          </div>
        </div>
      ) : null}
      {all.length === 0 ? (
        <p className="sd-empty">No payment method. One is needed only for paid plans.</p>
      ) : (
        <ul className="sd-list">
          {all.map((p) => (
            <li key={p.id} className="sd-list-row">
              <div className="sd-list-main">
                <CreditCard size={18} aria-hidden="true" className="subtle flex-none" />
                <div className="min-w-0">
                  <span className="sd-row-label">
                    {p.label} <span className="af-mono">•••• {p.last4}</span>{" "}
                    {p.isDefault ? <Badge tone="accent">Default</Badge> : null}
                  </span>
                  <p className="sd-row-hint">Sample card · expires {p.expires}</p>
                </div>
              </div>
              {manage ? (
                <div className="sd-list-actions">
                  {!p.isDefault ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => store.setDefaultPaymentMethod(p.id)}
                      >
                        Make default<span className="af-sr-only"> (card ending {p.last4})</span>
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRemove(p.id)}>
                        Remove<span className="af-sr-only"> card ending {p.last4}</span>
                      </Button>
                    </>
                  ) : (
                    <span className="text-xs subtle">
                      Make another card default to remove this one
                    </span>
                  )}
                </div>
              ) : null}
              {remove === p.id ? (
                <InlineConfirm
                  title="Remove this payment method?"
                  confirmLabel="Remove (simulated)"
                  danger
                  onCancel={() => setRemove(null)}
                  onConfirm={() => {
                    store.removePaymentMethod(p.id);
                    setRemove(null);
                  }}
                >
                  Open invoices are not paid with it after removal.
                </InlineConfirm>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {!manage ? (
        <p className="sd-readonly">Only owners and billing managers change payment methods.</p>
      ) : null}
    </SettingsGroup>
  );
}

function InvoicesGroup() {
  const ctx = useOrgContext();
  const all = [...ctx.scoped.invoices].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  return (
    <SettingsGroup id="invoices" title="Invoices" description="Sample invoices; not tax documents.">
      {all.length === 0 ? (
        <p className="sd-empty">
          No invoices yet. The first one is issued at the end of the first paid period.
        </p>
      ) : (
        <div className="sd-table-wrap">
          <table className="sd-table">
            <caption className="af-sr-only">Invoices</caption>
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col">Period</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">
                  Total
                </th>
                <th scope="col">
                  <span className="af-sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {all.map((i) => (
                <tr key={i.id}>
                  <th scope="row">
                    <SettingsLink to={`billing/invoice/${i.id}`} className="af-mono">
                      {i.number}
                    </SettingsLink>
                  </th>
                  <td>
                    {formatDate(i.periodStart).split(",")[0]} –{" "}
                    {formatDate(i.periodEnd).split(",")[0]}
                  </td>
                  <td>
                    <Status value={i.status} />
                  </td>
                  <td className="num">
                    {sampleAmount(i.lines.reduce((s, l) => s + l.sampleAmount, 0))}
                  </td>
                  <td className="sd-table-chevron">
                    <ChevronRight size={14} aria-hidden="true" className="subtle" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsGroup>
  );
}

function InvoiceDetail({ id }: { id: string }) {
  const ctx = useOrgContext();
  const inv = ctx.scoped.invoices.find((i) => i.id === id);
  if (!inv) return <NotFoundHere kind="Invoice" back="billing.invoices" backLabel="Billing" />;
  const total = inv.lines.reduce((s, l) => s + l.sampleAmount, 0);
  const pm = ctx.scoped.paymentMethods.find((p) => p.id === inv.paymentMethodId);
  return (
    <>
      <BackLink to="billing.invoices">Billing</BackLink>
      <div className="sd-detail-head">
        <div className="min-w-0">
          <h4 className="sd-detail-title af-mono">{inv.number}</h4>
          <p className="sd-row-hint">
            {ctx.org?.name} · issued {formatDate(inv.issuedAt)}
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => window.print()}>
          <Printer size={14} aria-hidden="true" /> Print
        </Button>
      </div>
      <SampleNote />
      <SettingsGroup id="invoice-summary" title="Summary">
        <Row label="Status">
          <Status value={inv.status} />
        </Row>
        <Row label="Period">
          {formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}
        </Row>
        <Row label="Paid with">
          {pm
            ? `${pm.label} ending ${pm.last4}`
            : inv.status === "void"
              ? "Voided, not paid"
              : "Not paid yet"}
        </Row>
      </SettingsGroup>
      <SettingsGroup id="invoice-lines" title="Lines">
        <div className="sd-table-wrap">
          <table className="sd-table">
            <caption className="af-sr-only">Invoice lines</caption>
            <thead>
              <tr>
                <th scope="col">Description</th>
                <th scope="col" className="num">
                  Quantity
                </th>
                <th scope="col" className="num">
                  Sample amount
                </th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((l, i) => (
                <tr key={i}>
                  <th scope="row">{l.description}</th>
                  <td className="num">
                    {fmt(l.quantity)} {l.unit}
                  </td>
                  <td className="num">{sampleAmount(l.sampleAmount)}</td>
                </tr>
              ))}
              <tr className="sd-table-total">
                <th scope="row">Total</th>
                <td />
                <td className="num">{sampleAmount(total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </SettingsGroup>
    </>
  );
}
