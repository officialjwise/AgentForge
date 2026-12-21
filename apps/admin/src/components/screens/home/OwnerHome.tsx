"use client";

import { ArrowRight, CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";
import { Badge, buttonProps, DataTable, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { formatAmount, formatDate, formatUtc } from "@/lib/format";
import { actionQueue, actorOf, PERIODS, type PreviewState } from "@/preview/runtime";
import { Figure, Freshness, PageHeader, StateBadge } from "../../ui/kit";
import { QueuePanel, RecentAudit, staffName } from "../common";

type Check = { label: string; state: "ok" | "open" | "unknown"; detail: string; href?: string };

function readiness(s: PreviewState): Check[] {
  const owners = s.staff.filter((p) => p.status === "active" && p.roles.includes("platform_owner"));
  const boot = s.audit.find((e) => e.row === 51);
  return [
    { label: "At least one active Platform Owner", state: owners.length > 0 ? "ok" : "open", detail: `${owners.length} active owner grant${owners.length === 1 ? "" : "s"} (invariant checked under a lock by 3C)` },
    { label: "Bootstrap ceremony recorded", state: boot ? "ok" : "open", detail: boot ? `Redeemed ${formatDate(boot.at)} · ${boot.id}` : "No record", href: boot ? `/audit/${boot.id}` : undefined },
    { label: "Recovery trust-anchor custody", state: "open", detail: "Owner decision OD-18; never recorded in the console or the repository" },
    { label: "Recovery waiting period", state: "open", detail: "Owner decision OD-18; no built-in value" },
    { label: "Redundant owner authenticators", state: "open", detail: "Owner decision OD-18 (with OD-17 authenticator policy)" },
    { label: "Recovery rehearsal", state: "unknown", detail: "Not run: governed recovery is a 3C capability" },
  ];
}

const checkIcon = { ok: CircleCheck, open: CircleAlert, unknown: CircleDashed };
const checkText = { ok: "Ready", open: "Open decision", unknown: "Unknown" };

export function OwnerHome({ s }: { s: PreviewState }) {
  const me = actorOf(s);
  const mine = actionQueue(s).filter((i) => i.id.startsWith("apr-"));
  const plans = s.plans;
  const planProposals = s.approvals.filter((a) => a.kind === "plan_definition");
  const orgCounts = { active: s.orgs.filter((o) => o.status === "active").length, trial: s.orgs.filter((o) => o.status === "trial").length, suspended: s.orgs.filter((o) => o.status === "suspended").length };
  const seats = s.orgs.reduce((n, o) => n + o.seats, 0);
  const activeStaff = s.staff.filter((p) => p.status === "active");
  const expiring = s.staff.flatMap((p) => Object.entries(p.grantExpiry ?? {}).map(([role, at]) => ({ p, role, at: at as string })));
  const liveConsents = s.consents.filter((c) => c.state === "granted");
  const pendingConsents = s.consents.filter((c) => c.state === "pending");
  const singleOp = s.approvals.filter((a) => a.mode === "single_operator");
  const checks = readiness(s);
  const openChecks = checks.filter((c) => c.state !== "ok").length;

  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Governance overview"
        lede={`${me.name}, Platform Owner. Business governance only: you decide grants, broadening changes, prices and plans, and you hold bootstrap and recovery. You have no standing access to tenant content, evidence or secrets.`}
        actions={
          <Link href="/approvals?view=awaiting" {...buttonProps({ variant: "primary" })}>
            Review {mine.length} pending decision{mine.length === 1 ? "" : "s"} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        }
      />

      <Panel aria-labelledby="biz">
        <PanelHeader id="biz" title="Business overview" description="Platform aggregates (class C1: no tenant content). Synthetic counts from the fixture snapshot." actions={<Freshness />} />
        <div className="figures">
          <Figure label="Organizations" value={s.orgs.length} note={`${orgCounts.active} active · ${orgCounts.trial} trial · ${orgCounts.suspended} suspended`} />
          <Figure label="Seats under plans" value={seats.toLocaleString("en-US")} unit="seats" note="Sum across organizations" />
          <Figure label="Active staff principals" value={activeStaff.length} note={`${s.staff.filter((p) => p.status === "invited").length} invited · ${s.staff.filter((p) => p.status === "suspended").length} suspended`} />
          {PERIODS.length ? <Figure label={`Revenue, ${PERIODS[PERIODS.length - 1]!.period}`} value={formatAmount(PERIODS[PERIODS.length - 1]!.revenue)} note="Synthetic, test currency XTS" /> : null}
        </div>
      </Panel>

      <div className="split">
        <div className="stack">
          <QueuePanel s={s} title="Pending governance decisions" />

          <Panel aria-labelledby="plans">
            <PanelHeader
              id="plans"
              title="Pricing and plan proposals"
              description="Tiers are working hypotheses. Prices, currency, taxes and the payment provider are owner and legal decisions; amounts here are synthetic XTS."
              actions={<Link href="/finance#plans">Finance</Link>}
            />
            <DataTable caption="Plan definitions">
              <thead>
                <tr>
                  <th scope="col">Plan</th>
                  <th scope="col">Price</th>
                  <th scope="col">Revision</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => {
                  const proposal = planProposals.find((a) => a.ref?.planId === p.id && (a.state === "proposed" || a.state === "cooling_off"));
                  return (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="subtle">Not recorded (owner and legal gate)</td>
                      <td className="tabular">{p.revision}</td>
                      <td>
                        {proposal ? (
                          <Link href={`/approvals/${proposal.id}`}>
                            <StateBadge state="in_review" /> <span className="af-sr-only">proposal </span>
                            <span className="mono">{proposal.id}</span>
                          </Link>
                        ) : (
                          <StateBadge state={p.status} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </Panel>

          <RecentAudit s={s} />
        </div>

        <div className="stack">
          <Panel aria-labelledby="recovery">
            <PanelHeader
              id="recovery"
              title="Recovery readiness"
              description={openChecks ? `${openChecks} of ${checks.length} items open: not ready for production activation.` : "All items ready."}
              actions={<Link href="/recovery">Details</Link>}
            />
            <ul className="row-list" aria-label="Recovery readiness checks">
              {checks.map((c) => {
                const Icon = checkIcon[c.state];
                return (
                  <li key={c.label} className="row-link" style={{ alignItems: "flex-start" }}>
                    <Icon size={16} aria-hidden="true" style={{ flex: "none", marginTop: 2, color: c.state === "ok" ? "var(--af-color-success)" : c.state === "open" ? "var(--af-color-warning)" : "var(--af-color-text-subtle)" }} />
                    <span className="row-main">
                      <span className="row-title block">{c.label}</span>
                      <span className="row-sub block">{c.href ? <Link href={c.href}>{c.detail}</Link> : c.detail}</span>
                    </span>
                    <Badge tone={c.state === "ok" ? "success" : c.state === "open" ? "warning" : "neutral"}>{checkText[c.state]}</Badge>
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel aria-labelledby="grants">
            <PanelHeader id="grants" title="Role grants" description="Who holds what. Ownership grants no operational role by itself." actions={<Link href="/staff">Staff and roles</Link>} />
            <PanelBody>
              <dl className="kv">
                <dt>Active grants</dt>
                <dd className="tabular">{activeStaff.reduce((n, p) => n + p.roles.length, 0)} across {activeStaff.length} principals</dd>
                <dt>Time-bound</dt>
                <dd>
                  {expiring.length === 0
                    ? "None"
                    : expiring.map((g) => (
                        <span key={`${g.p.id}-${g.role}`} className="block">
                          {g.p.name}: expires {formatDate(g.at)}
                        </span>
                      ))}
                </dd>
                <dt>Bootstrap exceptions</dt>
                <dd>{s.staff.filter((p) => p.origin === "bootstrap").map((p) => p.name).join(", ") || "None"} (listed for access review)</dd>
              </dl>
            </PanelBody>
          </Panel>

          <Panel aria-labelledby="priv">
            <PanelHeader id="priv" title="Privileged-access oversight" description="Delegated access and break-glass, as records only: no content is visible here." actions={<Link href="/access">Delegated access</Link>} />
            <PanelBody>
              <dl className="kv">
                <dt>Live consent grants</dt>
                <dd className="tabular">{liveConsents.length}</dd>
                <dt>Consent requests pending</dt>
                <dd className="tabular">{pendingConsents.length}</dd>
                <dt>Break-glass grants</dt>
                <dd className="tabular">0 active · 0 awaiting independent approval</dd>
                <dt>Single-operator actions to review</dt>
                <dd className="tabular">
                  {singleOp.length}
                  {singleOp.length ? <span className="subtle"> · latest {formatUtc(singleOp[singleOp.length - 1]!.createdAt)} by {staffName(s, singleOp[singleOp.length - 1]!.proposerId)}</span> : null}
                </dd>
              </dl>
            </PanelBody>
          </Panel>
        </div>
      </div>
    </div>
  );
}
