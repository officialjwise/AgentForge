"use client";

import {
  ArrowRight,
  Bot,
  Building2,
  CircleDollarSign,
  FileClock,
  Inbox,
  KeyRound,
  PackageCheck,
  Server,
  ShieldAlert,
  Users,
} from "lucide-react";
import Link from "next/link";
import { buttonProps, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { CLASS_LABEL } from "@/domain/matrix";
import { ROLE_IDS, ROLES, roleConflicts } from "@/domain/roles";
import { formatAmount, formatDate, formatUtc } from "@/lib/format";
import {
  actionQueue,
  actorOf,
  ALLOCATION_SERIES,
  INCIDENT_TREND,
  INVOICES,
  MODEL_USAGE,
  PERIODS,
  SECURITY_TREND,
  SUBSCRIPTIONS,
  TEST_CURRENCY,
  TICKET_TREND,
  WORKERS,
  type PreviewState,
} from "@/preview/runtime";
import { BarList, ColumnChart, LineChart } from "../../ui/charts";
import { ClassChip, Kpi, KpiStrip, PageHeader, StateBadge } from "../../ui/kit";
import { QueuePanel, RecentAudit, orgName, staffName } from "../common";
import { displayValue } from "../config/ConfigList";
import { ReadinessList, readiness } from "../recovery/readiness";
import { ChartPanel, ListPanel, Meter, type ListItem } from "./parts";

const OPEN = new Set(["proposed", "cooling_off"]);
const SEV_TONE = { sev1: "danger", sev2: "warning", sev3: "info" } as const;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const lastPeriod = () => PERIODS[PERIODS.length - 1];
const margin = (p: (typeof PERIODS)[number]) =>
  pct(p.revenue - p.infraCost - p.modelCost - p.otherCost, p.revenue);

function Lede({ s, text }: { s: PreviewState; text: string }) {
  const me = actorOf(s);
  return (
    <>
      <span className="font-medium" style={{ color: "var(--af-color-text)" }}>
        {me.name}
      </span>{" "}
      · {text}
    </>
  );
}

function openIncidents(s: PreviewState) {
  return s.incidents
    .filter((i) => i.state !== "resolved")
    .sort((a, b) => a.severity.localeCompare(b.severity));
}

/* Platform Owner ---------------------------------------------------------------------------- */

export function OwnerDashboard({ s }: { s: PreviewState }) {
  const mine = actionQueue(s).filter((i) => i.id.startsWith("apr-"));
  const p = lastPeriod();
  const workers = s.pools.reduce((n, x) => n + x.workers, 0);
  const ready = s.pools.reduce((n, x) => n + x.ready, 0);
  const incidents = openIncidents(s);
  const openEvents = s.securityEvents.filter((e) => e.state === "open");
  const triage = s.abuse.filter((a) => a.state === "triage");
  const activeStaff = s.staff.filter((x) => x.status === "active");
  const ro = s.rollouts[0];
  const attention: ListItem[] = [
    ...incidents.map((i) => ({
      key: i.id,
      title: i.title,
      sub: (
        <>
          {i.severity.toUpperCase()} incident · {i.state} · <span className="mono">{i.id}</span>
        </>
      ),
      href: `/infrastructure/incidents/${i.id}`,
      tone: SEV_TONE[i.severity],
    })),
    ...openEvents
      .filter((e) => e.severity !== "low")
      .map((e) => ({
        key: e.id,
        title: e.summary,
        sub: (
          <>
            Security event · {e.severity} · <span className="mono">{e.id}</span>
          </>
        ),
        href: `/security/events/${e.id}`,
        tone: "warning" as const,
      })),
    ...triage.map((a) => ({
      key: a.id,
      title: `Abuse case ${a.id} in triage`,
      sub: orgName(s, a.org),
      href: "/security",
      tone: "warning" as const,
    })),
    ...SUBSCRIPTIONS.filter((x) => x.state === "past_due").map((x) => ({
      key: `sub-${x.org}`,
      title: `${orgName(s, x.org)} is past due`,
      sub: `${x.plan} · ${x.seats} seats`,
      href: "/finance",
      tone: "info" as const,
    })),
  ];
  const decisions = s.config.filter((c) => c.openDecision && c.source === "unset");
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Governance overview"
        lede={
          <Lede
            s={s}
            text="Platform Owner. Decisions, platform health and governance across every domain. No standing access to tenant content, evidence or secrets."
          />
        }
        actions={
          <Link href="/approvals" {...buttonProps({ variant: "primary" })}>
            Review {mine.length} decision{mine.length === 1 ? "" : "s"}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        }
      />
      <KpiStrip label="Platform by domain">
        <Kpi
          icon={Building2}
          label="Organizations"
          value={s.orgs.length}
          note={`${s.orgs.filter((o) => o.status === "active").length} active · ${s.orgs.filter((o) => o.status === "trial").length} trial · ${s.orgs.filter((o) => o.status === "suspended").length} suspended`}
          href="/organizations"
        />
        <Kpi
          icon={Server}
          label="Infrastructure"
          value={`${ready}/${workers}`}
          unit="workers ready"
          note={`${incidents.length} open incident${incidents.length === 1 ? "" : "s"}`}
          href="/infrastructure"
          tone={incidents.some((i) => i.severity === "sev1") ? "danger" : undefined}
        />
        <Kpi
          icon={Bot}
          label="AI operations"
          value={`${s.models.filter((m) => m.state === "active").length}/${s.models.length}`}
          unit="models active"
          note={ro ? `${ro.subject} ${ro.to}: ${ro.stage.replace(/_/g, " ")}` : "no rollout"}
          href="/ai-operations"
        />
        <Kpi
          icon={ShieldAlert}
          label="Security"
          value={openEvents.length}
          unit="open events"
          note={`${triage.length} abuse case${triage.length === 1 ? "" : "s"} in triage`}
          href="/security"
          tone={
            openEvents.some((e) => e.severity === "high")
              ? "danger"
              : openEvents.length
                ? "warning"
                : undefined
          }
        />
        {p ? (
          <Kpi
            icon={CircleDollarSign}
            label={`Revenue ${p.period}`}
            value={formatAmount(p.revenue, TEST_CURRENCY)}
            note={`Margin ${margin(p)}% · synthetic ${TEST_CURRENCY}`}
            href="/finance"
          />
        ) : null}
        <Kpi
          icon={Users}
          label="Staff"
          value={activeStaff.length}
          unit="active"
          note={`${s.staff.filter((x) => x.status === "invited").length} invited · ${s.staff.filter((x) => x.status === "suspended").length} suspended`}
          href="/staff"
        />
      </KpiStrip>

      <div className="split">
        <div className="stack">
          <QueuePanel s={s} title="Decisions awaiting you" />
          <ChartPanel
            id="own-rev"
            title="Revenue and cost by period"
            description={`Test currency ${TEST_CURRENCY}. Margin is revenue less infrastructure, model and other cost.`}
          >
            <ColumnChart
              caption={`Revenue and cost by period, synthetic ${TEST_CURRENCY}`}
              categories={PERIODS.map((x) => x.period)}
              series={[
                { label: "Revenue", values: PERIODS.map((x) => x.revenue) },
                { label: "Infrastructure", values: PERIODS.map((x) => x.infraCost) },
                { label: "Model", values: PERIODS.map((x) => x.modelCost) },
              ]}
              unit={TEST_CURRENCY}
              format={(v) => v.toLocaleString("en-US")}
            />
          </ChartPanel>
          <ListPanel
            id="own-od"
            title="Governance decisions"
            description="Owner decisions with no value. The console never fills them with a default."
            items={decisions.map((c) => ({
              key: c.key,
              title: <span className="mono">{c.key}</span>,
              sub: displayValue(c),
              href: `/configuration/${encodeURIComponent(c.key)}`,
              trailing: <span className="chip">{c.openDecision}</span>,
            }))}
            empty={{
              title: "No open decisions",
              body: "Every owner decision has a recorded value.",
            }}
          />
        </div>
        <div className="stack">
          <ListPanel
            id="own-att"
            title="Critical attention"
            description="Incidents, security, abuse and collections across domains."
            items={attention}
            empty={{
              title: "Nothing critical",
              body: "No open incident, high-severity event or past-due account.",
            }}
          />
          <Panel aria-labelledby="own-rec">
            <PanelHeader
              id="own-rec"
              title="Recovery readiness"
              description="Not ready for production activation while owner decisions are open."
              actions={<Link href="/recovery">Details</Link>}
            />
            <ReadinessList checks={readiness(s).filter((c) => c.state !== "ok")} />
          </Panel>
        </div>
      </div>
      <RecentAudit s={s} title="Staff activity" limit={6} />
    </div>
  );
}

/* Super Administrator ----------------------------------------------------------------------- */

export function SuperDashboard({ s }: { s: PreviewState }) {
  const active = s.staff.filter((x) => x.status === "active");
  const roleProps = s.approvals.filter((a) => a.kind === "role_grant" && OPEN.has(a.state));
  const configProps = s.approvals.filter(
    (a) => (a.kind === "config_change" || a.kind === "config_rollback") && OPEN.has(a.state),
  );
  const expiring = s.staff.filter((x) => x.grantExpiry && Object.keys(x.grantExpiry).length > 0);
  const attention: ListItem[] = [
    ...s.staff
      .filter((x) => x.status === "invited")
      .map((x) => ({
        key: `inv-${x.id}`,
        title: x.name,
        sub: `Invited · ${x.authenticator === "not enrolled" ? "no authenticator enrolled yet" : x.authenticator}`,
        href: `/staff?focus=${x.id}`,
        tone: "info" as const,
        trailing: <StateBadge state="invited" />,
      })),
    ...s.staff
      .filter((x) => x.status === "suspended")
      .map((x) => ({
        key: `sus-${x.id}`,
        title: x.name,
        sub: "Suspended · sessions revoked",
        href: `/staff?focus=${x.id}`,
        tone: "warning" as const,
        trailing: <StateBadge state="suspended" />,
      })),
    ...expiring.map((x) => ({
      key: `exp-${x.id}`,
      title: x.name,
      sub: `Time-bound grant: ${Object.entries(x.grantExpiry ?? {})
        .map(([r, at]) => `${ROLES[r as keyof typeof ROLES]?.short ?? r} until ${formatDate(at!)}`)
        .join(", ")}`,
      href: `/staff?focus=${x.id}`,
      tone: "neutral" as const,
    })),
  ];
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Staff and configuration"
        lede={
          <Lede
            s={s}
            text="Super Administrator. Staff accounts, role proposals and general configuration. You never grant a role to yourself or approve your own proposal."
          />
        }
        actions={
          <>
            <Link href="/staff" {...buttonProps({ variant: "primary" })}>
              Manage staff
            </Link>
            <Link href="/configuration" {...buttonProps({ variant: "secondary" })}>
              Configuration
            </Link>
          </>
        }
      />
      <KpiStrip label="Staff summary">
        <Kpi
          icon={Users}
          label="Active principals"
          value={active.length}
          note={`${active.reduce((n, x) => n + x.roles.length, 0)} role grants`}
          href="/staff"
        />
        <Kpi
          label="Invited"
          value={s.staff.filter((x) => x.status === "invited").length}
          note="awaiting enrollment"
          href="/staff"
        />
        <Kpi
          label="Suspended"
          value={s.staff.filter((x) => x.status === "suspended").length}
          note="sessions revoked"
          href="/staff"
          tone={s.staff.some((x) => x.status === "suspended") ? "warning" : undefined}
        />
        <Kpi
          label="Role proposals open"
          value={roleProps.length}
          note="class B, a second approver decides"
          href="/approvals"
        />
        <Kpi
          label="Configuration proposals"
          value={configProps.length}
          note="versioned, governed activation"
          href="/configuration"
        />
      </KpiStrip>
      <div className="split" data-side="left">
        <ChartPanel
          id="sup-cov"
          title="Role coverage"
          description="Active principals holding each role. The Auditor excludes every mutating role."
        >
          <BarList
            caption="Active principals per role"
            unit="principals"
            items={ROLE_IDS.map((r) => ({
              label: ROLES[r].label,
              value: active.filter((x) => x.roles.includes(r)).length,
              href: "/staff",
              tone: active.some((x) => x.roles.includes(r))
                ? ("accent" as const)
                : ("warning" as const),
            }))}
          />
        </ChartPanel>
        <div className="stack">
          <ListPanel
            id="sup-att"
            title="Staff needing attention"
            description="Invitations, suspensions and time-bound grants."
            items={attention}
            empty={{
              title: "Nothing to review",
              body: "No invitation, suspension or expiring grant.",
            }}
          />
          <ListPanel
            id="sup-prop"
            title="Open proposals"
            description="Role grants and configuration changes awaiting a decision."
            items={[...roleProps, ...configProps].map((a) => ({
              key: a.id,
              title: a.title,
              sub: (
                <>
                  {CLASS_LABEL[a.cls]} · proposed by {staffName(s, a.proposerId)}
                </>
              ),
              href: `/approvals/${a.id}`,
              trailing: (
                <span className="mono subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                  {a.id}
                </span>
              ),
              tone: a.cls === "C" ? ("danger" as const) : ("warning" as const),
            }))}
            empty={{
              title: "No open proposals",
              body: "Propose a role or a configuration change from its page.",
            }}
          />
        </div>
      </div>
      <div className="split" data-even="true">
        <QueuePanel s={s} />
        <RecentAudit s={s} title="Your recent actions" />
      </div>
    </div>
  );
}

/* Infrastructure Administrator ------------------------------------------------------------ */

export function InfraDashboard({ s }: { s: PreviewState }) {
  const workers = s.pools.reduce((n, x) => n + x.workers, 0);
  const ready = s.pools.reduce((n, x) => n + x.ready, 0);
  const incidents = openIncidents(s);
  const collectorIssues = WORKERS.filter((w) => w.collector !== "healthy");
  const now = ALLOCATION_SERIES[ALLOCATION_SERIES.length - 1];
  const peak = ALLOCATION_SERIES.reduce((m, x) => Math.max(m, x.value), 0);
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Fleet operations"
        lede={
          <Lede
            s={s}
            text="Infrastructure Administrator. Pools, capacity, maintenance and operational incidents. No billing, security policy or tenant content."
          />
        }
        actions={
          <>
            <Link href="/infrastructure" {...buttonProps({ variant: "primary" })}>
              Open infrastructure
            </Link>
            {incidents[0] ? (
              <Link
                href={`/infrastructure/incidents/${incidents[0].id}`}
                {...buttonProps({ variant: "secondary" })}
              >
                Current incident
              </Link>
            ) : null}
          </>
        }
      />
      <KpiStrip label="Fleet summary">
        <Kpi
          icon={Server}
          label="Workers ready"
          value={`${ready}/${workers}`}
          note={`${s.pools.length} pools · ${s.pools.filter((p) => p.cordoned).length} cordoned`}
          href="/infrastructure"
        />
        <Kpi
          label="Allocation now"
          value={now ? `${now.value}%` : "—"}
          note={`peak ${peak}% in 24 h · synthetic`}
          href="/infrastructure"
        />
        <Kpi
          label="Open incidents"
          value={incidents.length}
          note={incidents.map((i) => i.severity.toUpperCase()).join(" · ") || "none"}
          tone={incidents.length ? "warning" : undefined}
          href="/infrastructure"
        />
        <Kpi
          label="Collector issues"
          value={collectorIssues.length}
          note="degraded, unknown or not started"
          tone={collectorIssues.length ? "warning" : undefined}
          href="/infrastructure"
        />
        <Kpi
          label="Maintenance"
          value={s.maintenance.filter((m) => m.state !== "ended").length}
          note="requested or active windows"
          href="/infrastructure"
        />
      </KpiStrip>
      <ChartPanel
        id="inf-alloc"
        title="Allocation, last 24 hours"
        description="Percent of pool ceilings allocated, hourly. Advertised allocation excludes host overhead."
      >
        <LineChart
          caption="Allocation, percent of pool ceilings, last 24 hours (synthetic)"
          xLabels={ALLOCATION_SERIES.map((x) => x.hour)}
          series={[{ label: "Allocated", values: ALLOCATION_SERIES.map((x) => x.value) }]}
          unit="%"
          yMax={100}
          format={(v) => `${v}%`}
        />
      </ChartPanel>
      <div className="split">
        <Panel aria-labelledby="inf-pools">
          <PanelHeader
            id="inf-pools"
            title="Pools"
            description="Workers against ceiling. Memory is never overcommitted; CPU overcommit is not approved."
            actions={<Link href="/infrastructure">All pools</Link>}
          />
          <ul className="row-list">
            {s.pools.map((p) => (
              <li key={p.id} className="row-link">
                <span className="row-main">
                  <span className="row-title block mono">{p.id}</span>
                  <span className="row-sub block">
                    {p.arch} · {p.profile} · {p.region}
                  </span>
                </span>
                <span style={{ width: "9rem" }}>
                  <span
                    className="block tabular"
                    style={{ fontSize: "var(--af-text-xs)", textAlign: "right" }}
                  >
                    {p.ready} ready · {p.workers}/{p.ceiling}
                  </span>
                  <Meter
                    value={p.workers}
                    max={p.ceiling}
                    label={`${p.id}: ${p.workers} of ${p.ceiling} workers`}
                    tone={p.workers / Math.max(1, p.ceiling) > 0.85 ? "warning" : undefined}
                  />
                </span>
                <StateBadge state={p.cordoned ? "cordoned" : p.draining ? "draining" : "active"} />
              </li>
            ))}
          </ul>
        </Panel>
        <ListPanel
          id="inf-inc"
          title="Open incidents"
          items={incidents.map((i) => ({
            key: i.id,
            title: i.title,
            sub: (
              <>
                {i.severity.toUpperCase()} · {i.state} · opened {formatUtc(i.openedAt)}
              </>
            ),
            href: `/infrastructure/incidents/${i.id}`,
            tone: SEV_TONE[i.severity],
            trailing: (
              <span className="mono subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                {i.id}
              </span>
            ),
          }))}
          empty={{ title: "No open incidents", body: "Every incident is resolved." }}
        />
      </div>
      <div className="split" data-even="true">
        <ChartPanel
          id="inf-trend"
          title="Incidents per week"
          description="By severity, last six weeks."
        >
          <ColumnChart
            caption="Incidents per week by severity (synthetic)"
            categories={INCIDENT_TREND.map((x) => x.week)}
            series={[
              { label: "SEV1", values: INCIDENT_TREND.map((x) => x.sev1) },
              { label: "SEV2", values: INCIDENT_TREND.map((x) => x.sev2) },
              { label: "SEV3", values: INCIDENT_TREND.map((x) => x.sev3) },
            ]}
            unit="incidents"
          />
        </ChartPanel>
        <ListPanel
          id="inf-col"
          title="Worker health"
          description="Collectors that are not healthy. Coverage is reported with its gaps."
          synthetic
          items={collectorIssues.map((w) => ({
            key: w.id,
            title: <span className="mono">{w.id}</span>,
            sub: `${w.pool} · enrollment ${w.enrollment} · heartbeat ${w.heartbeat}`,
            href: "/infrastructure",
            tone: w.collector === "degraded" ? ("warning" as const) : ("neutral" as const),
            trailing: <StateBadge state={w.collector} />,
          }))}
          empty={{
            title: "All collectors healthy",
            body: "Every worker reports a healthy collector.",
          }}
        />
      </div>
      <RecentAudit
        s={s}
        title="Infrastructure activity"
        filter={(e) =>
          e.row !== null && ((e.row >= 17 && e.row <= 24) || e.row === 45 || e.row === 46)
        }
      />
    </div>
  );
}

/* Security Administrator ------------------------------------------------------------------ */

export function SecurityDashboard({ s }: { s: PreviewState }) {
  const open = s.securityEvents.filter((e) => e.state === "open");
  const drift = s.tools.filter((t) => t.state !== "approved");
  const triage = s.abuse.filter((a) => a.state === "triage");
  const sevOrder = { high: 0, medium: 1, low: 2 } as Record<string, number>;
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Security posture"
        lede={
          <Lede
            s={s}
            text="Security Administrator. Detections, abuse handling, the tool registry and policy defaults. You never approve your own break-glass."
          />
        }
        actions={
          <>
            <Link href="/security" {...buttonProps({ variant: "primary" })}>
              Open security
            </Link>
            <Link href="/access" {...buttonProps({ variant: "secondary" })}>
              Delegated access
            </Link>
          </>
        }
      />
      <KpiStrip label="Security summary">
        <Kpi
          icon={ShieldAlert}
          label="Open events"
          value={open.length}
          note={`${open.filter((e) => e.severity === "high").length} high severity`}
          tone={
            open.some((e) => e.severity === "high") ? "danger" : open.length ? "warning" : undefined
          }
          href="/security"
        />
        <Kpi
          label="Abuse in triage"
          value={triage.length}
          note="reviewed by an authorized role"
          href="/security"
        />
        <Kpi
          label="Tools needing a pin"
          value={drift.length}
          note="drifted or never approved"
          tone={drift.length ? "warning" : undefined}
          href="/security"
        />
        <Kpi
          icon={KeyRound}
          label="Break-glass requests"
          value={s.breakGlass.length}
          note="none issued while OD-19 is open"
          href="/access"
        />
        <Kpi
          label="Live consent grants"
          value={s.consents.filter((c) => c.state === "granted").length}
          note="0 is a value, not missing"
          href="/access"
        />
      </KpiStrip>
      <div className="split">
        <ListPanel
          id="sec-ev"
          title="Security events"
          description="Open first, by severity. Operational metadata only."
          items={[...s.securityEvents]
            .sort(
              (a, b) =>
                (a.state === "open" ? 0 : 1) - (b.state === "open" ? 0 : 1) ||
                (sevOrder[a.severity] ?? 3) - (sevOrder[b.severity] ?? 3),
            )
            .map((e) => ({
              key: e.id,
              title: e.summary,
              sub: (
                <>
                  <span className="mono">{e.rule}</span> · {e.org ? orgName(s, e.org) : "platform"}{" "}
                  · {formatUtc(e.at)}
                </>
              ),
              href: `/security/events/${e.id}`,
              tone:
                e.state !== "open"
                  ? ("neutral" as const)
                  : e.severity === "high"
                    ? ("danger" as const)
                    : e.severity === "medium"
                      ? ("warning" as const)
                      : ("info" as const),
              trailing: <StateBadge state={e.state} />,
            }))}
          empty={{ title: "No security events", body: "No rule has fired in this window." }}
        />
        <ChartPanel
          id="sec-trend"
          title="Events and policy denials"
          description="Per week, last six weeks."
        >
          <LineChart
            caption="Security events and policy denials per week (synthetic)"
            xLabels={SECURITY_TREND.map((x) => x.week)}
            series={[
              { label: "Policy denials", values: SECURITY_TREND.map((x) => x.policyDenials) },
              {
                label: "Security events",
                values: SECURITY_TREND.map((x) => x.events),
                dashed: true,
              },
            ]}
            unit="per week"
            height={200}
          />
        </ChartPanel>
      </div>
      <div className="split" data-even="true">
        <ListPanel
          id="sec-tools"
          title="Tool registry"
          description="A drifted tool is refused until re-approved (row 37, class B)."
          items={s.tools.map((t) => ({
            key: t.id,
            title: <span className="mono">{t.name}</span>,
            sub: (
              <>
                {t.server} · {t.version} · <span className="mono">{t.digest}</span>
              </>
            ),
            href: "/security#tools",
            tone: t.state === "approved" ? undefined : ("warning" as const),
            trailing: <StateBadge state={t.state === "approved" ? "approved pin" : t.state} />,
          }))}
          empty={{ title: "No tools", body: "No MCP tool is registered." }}
        />
        <ListPanel
          id="sec-abuse"
          title="Abuse cases"
          description="Never opened from a single heuristic; containment is reversible."
          items={s.abuse.map((a) => ({
            key: a.id,
            title: `${a.id} · ${orgName(s, a.org)}`,
            sub: `${a.containment} · ${a.reviewer ? `reviewer ${staffName(s, a.reviewer)}` : "no reviewer yet"}`,
            href: "/security",
            tone: a.state === "triage" ? ("warning" as const) : undefined,
            trailing: <StateBadge state={a.state} />,
          }))}
          empty={{ title: "No abuse cases", body: "Nothing is under review." }}
        />
      </div>
      <RecentAudit
        s={s}
        title="Security activity"
        filter={(e) => e.row !== null && [27, 28, 35, 36, 37, 38, 42].includes(e.row)}
      />
    </div>
  );
}

/* Finance Administrator ------------------------------------------------------------------- */

export function FinanceDashboard({ s }: { s: PreviewState }) {
  const p = lastPeriod();
  const prev = PERIODS[PERIODS.length - 2];
  const pastDue = SUBSCRIPTIONS.filter((x) => x.state === "past_due");
  const failed = INVOICES.filter((x) => x.state === "payment_failed");
  const pendingAdj = s.adjustments.filter((a) => a.state === "proposed");
  const unreconciled = s.adjustments.filter(
    (a) => (a.state === "posted" || a.state === "rejected") && !a.reconciled,
  );
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Finance overview"
        lede={
          <Lede
            s={s}
            text="Finance Administrator. Plans, entitlements, adjustments, reconciliation, cost and margin. Synthetic figures in a test currency; no price is recorded."
          />
        }
        actions={
          <Link href="/finance" {...buttonProps({ variant: "primary" })}>
            Open finance
          </Link>
        }
      />
      <KpiStrip label="Finance summary">
        {p ? (
          <Kpi
            icon={CircleDollarSign}
            label={`Revenue ${p.period}`}
            value={formatAmount(p.revenue, TEST_CURRENCY)}
            note={
              prev
                ? `${p.revenue >= prev.revenue ? "+" : ""}${pct(p.revenue - prev.revenue, prev.revenue)}% on ${prev.period}`
                : undefined
            }
            href="/finance"
          />
        ) : null}
        {p ? (
          <Kpi
            label="Gross margin"
            value={`${margin(p)}%`}
            note="after infrastructure, model and other cost"
            href="/finance"
          />
        ) : null}
        <Kpi
          label="Past due"
          value={pastDue.length}
          note={pastDue.map((x) => orgName(s, x.org)).join(", ") || "none"}
          tone={pastDue.length ? "warning" : undefined}
          href="/finance"
        />
        <Kpi
          label="Failed payments"
          value={failed.length}
          note="invoices needing recovery"
          tone={failed.length ? "danger" : undefined}
          href="/finance"
        />
        <Kpi
          label="Adjustments pending"
          value={pendingAdj.length}
          note={`${unreconciled.length} awaiting reconciliation`}
          href="/finance"
        />
      </KpiStrip>
      <div className="split">
        <ChartPanel
          id="fin-chart"
          title="Revenue and cost by period"
          description={`Last three periods, synthetic ${TEST_CURRENCY}.`}
        >
          <ColumnChart
            caption={`Revenue and cost by period, synthetic ${TEST_CURRENCY}`}
            categories={PERIODS.map((x) => x.period)}
            series={[
              { label: "Revenue", values: PERIODS.map((x) => x.revenue) },
              { label: "Infrastructure", values: PERIODS.map((x) => x.infraCost) },
              { label: "Model", values: PERIODS.map((x) => x.modelCost) },
              { label: "Other", values: PERIODS.map((x) => x.otherCost) },
            ]}
            unit={TEST_CURRENCY}
            format={(v) => v.toLocaleString("en-US")}
            height={210}
          />
        </ChartPanel>
        <ListPanel
          id="fin-col"
          title="Collections"
          description="Accounts that need follow-up."
          synthetic
          items={[
            ...failed.map((i) => ({
              key: i.id,
              title: `${orgName(s, i.org)} · ${formatAmount(i.amount, TEST_CURRENCY)}`,
              sub: (
                <>
                  Payment failed · <span className="mono">{i.id}</span> · period {i.period}
                </>
              ),
              href: "/finance",
              tone: "danger" as const,
              trailing: <StateBadge state={i.state} />,
            })),
            ...pastDue.map((x) => ({
              key: `pd-${x.org}`,
              title: orgName(s, x.org),
              sub: `${x.plan} · ${x.seats} seats · renewal ${x.renews}`,
              href: "/finance",
              tone: "warning" as const,
              trailing: <StateBadge state={x.state} />,
            })),
          ]}
          empty={{
            title: "Nothing to collect",
            body: "No failed payment or past-due subscription.",
          }}
        />
      </div>
      <div className="split" data-even="true">
        <ListPanel
          id="fin-adj"
          title="Adjustments"
          description="Credits and refunds; amounts over the threshold (OD-21) need an independent approver."
          items={s.adjustments.map((a) => ({
            key: a.id,
            title: `${a.kind === "credit" ? "Credit" : "Refund"} ${formatAmount(a.amount, TEST_CURRENCY)} · ${orgName(s, a.org)}`,
            sub: (
              <>
                <span className="mono">{a.id}</span>
                {a.approvalId ? <> · {a.approvalId}</> : null} ·{" "}
                {a.reconciled ? "reconciled" : "not reconciled"}
              </>
            ),
            href: a.approvalId ? `/approvals/${a.approvalId}` : "/finance",
            trailing: <StateBadge state={a.state} />,
          }))}
          empty={{ title: "No adjustments", body: "No credit or refund has been proposed." }}
        />
        <ListPanel
          id="fin-plans"
          title="Plan definitions"
          description="Working hypotheses. Prices are an owner and legal decision and are not recorded."
          items={s.plans.map((x) => ({
            key: x.id,
            title: x.name,
            sub: `Revision ${x.revision} · price not recorded`,
            href: "/finance#plans",
            trailing: <StateBadge state={x.status} />,
          }))}
          empty={{ title: "No plans", body: "No plan definition exists." }}
        />
      </div>
      <RecentAudit
        s={s}
        title="Finance activity"
        filter={(e) => e.row !== null && e.row >= 31 && e.row <= 34}
      />
    </div>
  );
}

/* AI Operations Administrator ------------------------------------------------------------- */

const STAGES = ["draft", "staged", "active"] as const;

export function AiOpsDashboard({ s }: { s: PreviewState }) {
  const active = s.routing.find((r) => r.state === "active");
  const candidate = s.routing.find((r) => r.state === "candidate" || r.state === "staged");
  const unreviewed = s.evaluations.filter((e) => !e.reviewedBy);
  const ro = s.rollouts[0];
  const stageIndex = ro
    ? ro.stage.includes("activ") || ro.stage === "active"
      ? 2
      : ro.stage.includes("stage")
        ? 1
        : 0
    : -1;
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="AI operations"
        lede={
          <Lede
            s={s}
            text="AI Operations Administrator. Activation and rollout of reviewed model, routing and agent versions. Provider keys are never readable."
          />
        }
        actions={
          <Link href="/ai-operations" {...buttonProps({ variant: "primary" })}>
            Open AI operations
          </Link>
        }
      />
      <KpiStrip label="AI operations summary">
        <Kpi
          icon={Bot}
          label="Models active"
          value={`${s.models.filter((m) => m.state === "active").length}/${s.models.length}`}
          note={`${s.models.filter((m) => m.state === "disabled").length} disabled`}
          href="/ai-operations"
        />
        <Kpi
          label="Routing"
          value={active?.version ?? "—"}
          unit="active"
          note={candidate ? `${candidate.version} ${candidate.state}` : "no candidate"}
          href="/ai-operations"
        />
        <Kpi
          label="Evaluations to review"
          value={unreviewed.length}
          note="activation needs a reviewed evaluation"
          tone={unreviewed.length ? "warning" : undefined}
          href="/ai-operations"
        />
        <Kpi
          label="Agent manifests"
          value={s.agents.filter((a) => a.state !== "active").length}
          unit="pending"
          note={`${s.agents.filter((a) => a.widens).length} widen permissions (Security approves)`}
          href="/ai-operations"
        />
      </KpiStrip>
      <div className="split" data-side="left">
        <div className="stack">
          <ChartPanel id="ai-use" title="Runs by model" description="Last 7 days.">
            <BarList
              caption="Runs by model, last 7 days (synthetic)"
              unit="runs"
              items={MODEL_USAGE.map((m) => ({
                label: m.model,
                value: m.runs,
                href: "/ai-operations",
                tone: m.runs === 0 ? ("neutral" as const) : ("accent" as const),
              }))}
              format={(v) => v.toLocaleString("en-US")}
            />
          </ChartPanel>
          <ChartPanel
            id="ai-tok"
            title="Tokens by model"
            description="Millions, input and output, last 7 days."
          >
            <ColumnChart
              caption="Tokens by model in millions, last 7 days (synthetic)"
              categories={MODEL_USAGE.map((m) => m.model)}
              series={[
                { label: "Input", values: MODEL_USAGE.map((m) => m.inputMTokens) },
                { label: "Output", values: MODEL_USAGE.map((m) => m.outputMTokens) },
              ]}
              unit="M tokens"
              height={170}
            />
          </ChartPanel>
        </div>
        <div className="stack">
          {ro ? (
            <Panel aria-labelledby="ai-ro">
              <PanelHeader
                id="ai-ro"
                title={`Rollout ${ro.id}: ${ro.subject} ${ro.from} → ${ro.to}`}
                description={`Evaluation ${ro.evaluationId}. Each step is a class B proposal.`}
                actions={<StateBadge state={ro.stage} />}
              />
              <PanelBody>
                <ol className="steps" aria-label="Rollout stages">
                  {STAGES.map((st, i) => (
                    <li
                      key={st}
                      data-state={
                        i < stageIndex ? "done" : i === stageIndex ? "current" : undefined
                      }
                    >
                      <span className="step-dot">{i + 1}</span> {st}
                    </li>
                  ))}
                </ol>
                <p
                  className="subtle"
                  style={{ marginTop: "0.75rem", fontSize: "var(--af-text-xs)" }}
                >
                  {ro.history[ro.history.length - 1]?.text}
                </p>
              </PanelBody>
            </Panel>
          ) : null}
          <ListPanel
            id="ai-ev"
            title="Evaluations"
            description="Synthetic repositories; outcomes are measured, not self-assessed."
            items={s.evaluations.map((e) => ({
              key: e.id,
              title: `${e.id} · ${e.subject}`,
              sub: `${e.passed} passed · ${e.failed} failed · ${e.policyViolations} policy violations · ${e.suite}`,
              href: "/ai-operations#evaluations",
              tone: e.reviewedBy ? undefined : ("accent" as const),
              trailing: <StateBadge state={e.reviewedBy ? "reviewed" : "pending"} />,
            }))}
            empty={{ title: "No evaluations", body: "No evaluation has run." }}
          />
          <ListPanel
            id="ai-ag"
            title="Agent manifests"
            items={s.agents.map((a) => ({
              key: a.id,
              title: (
                <>
                  <span className="mono">{a.id}</span> {a.version}
                </>
              ),
              sub: a.change,
              href: "/ai-operations",
              tone: a.widens ? ("warning" as const) : undefined,
              trailing: <StateBadge state={a.state} />,
            }))}
            empty={{ title: "No agents", body: "No agent manifest exists." }}
          />
        </div>
      </div>
      <RecentAudit
        s={s}
        title="AI operations activity"
        filter={(e) => e.row !== null && e.row >= 10 && e.row <= 16}
      />
    </div>
  );
}

/* Release Manager --------------------------------------------------------------------------- */

export function ReleaseDashboard({ s }: { s: PreviewState }) {
  const promotions = s.approvals.filter((a) => a.kind === "release_promotion" && OPEN.has(a.state));
  const flags = s.config.filter((c) => c.key.startsWith("flags."));
  const channels = ["stable", "preview", "nightly"] as const;
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Release channels"
        lede={
          <Lede
            s={s}
            text="Release Manager. Release metadata, channels, rollouts and revocation. Stable promotion needs a second person; signing keys are never readable."
          />
        }
        actions={
          <Link href="/releases" {...buttonProps({ variant: "primary" })}>
            Open releases
          </Link>
        }
      />
      <KpiStrip label="Channel summary">
        {channels.map((c) => {
          const cur = s.releases.find((r) => r.channel === c && r.state === "current");
          return (
            <Kpi
              key={c}
              icon={PackageCheck}
              label={`${c[0]!.toUpperCase()}${c.slice(1)}`}
              value={
                <span className="mono" style={{ fontSize: "var(--af-text-base)" }}>
                  {cur?.version ?? "none"}
                </span>
              }
              note="metadata only, no artifact"
              href={cur ? `/releases?release=${encodeURIComponent(cur.id)}` : "/releases"}
            />
          );
        })}
        <Kpi
          label="Promotions pending"
          value={promotions.length}
          note="awaiting a second approver"
          tone={promotions.length ? "warning" : undefined}
          href="/approvals"
        />
        <Kpi
          label="Revoked"
          value={s.releases.filter((r) => r.state === "revoked").length}
          note="refused by clients once 14D exists"
          href="/releases"
        />
      </KpiStrip>
      <div className="split">
        <Panel aria-labelledby="rel-ch">
          <PanelHeader
            id="rel-ch"
            title="Releases by channel"
            actions={<Link href="/releases">All records</Link>}
          />
          <ul className="row-list">
            {s.releases.map((r) => (
              <li key={r.id}>
                <Link href={`/releases?release=${encodeURIComponent(r.id)}`} className="row-link">
                  <span className="row-main">
                    <span className="row-title block mono">{r.version}</span>
                    <span className="row-sub block">
                      {r.rollout} · {r.notes}
                    </span>
                  </span>
                  <span className="chip">{r.channel}</span>
                  <StateBadge state={r.state} />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="stack">
          <ListPanel
            id="rel-pr"
            title="Pending promotions"
            items={promotions.map((a) => ({
              key: a.id,
              title: a.title,
              sub: (
                <>
                  {CLASS_LABEL[a.cls]} · proposed by {staffName(s, a.proposerId)}
                </>
              ),
              href: `/approvals/${a.id}`,
              tone: "warning" as const,
              trailing: (
                <span className="mono subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                  {a.id}
                </span>
              ),
            }))}
            empty={{
              title: "No pending promotions",
              body: "Propose a promotion from a release record.",
            }}
          />
          <ListPanel
            id="rel-fl"
            title="Feature flags"
            description="Routine flags are yours to change; security-sensitive flags need a second person."
            items={flags.map((c) => ({
              key: c.key,
              title: <span className="mono">{c.key}</span>,
              sub: displayValue(c),
              href: `/configuration/${encodeURIComponent(c.key)}`,
              trailing: <ClassChip cls={c.row === 44 ? "B" : "routine"} />,
            }))}
            empty={{ title: "No flags", body: "No feature flag is registered." }}
          />
        </div>
      </div>
      <RecentAudit
        s={s}
        title="Release activity"
        filter={(e) => e.row !== null && e.row >= 39 && e.row <= 44}
      />
    </div>
  );
}

/* Customer Support Agent -------------------------------------------------------------------- */

const PRIORITY = { urgent: 0, high: 1, normal: 2, low: 3 } as const;

export function SupportDashboard({ s }: { s: PreviewState }) {
  const open = s.tickets
    .filter((t) => t.state !== "resolved")
    .sort((a, b) => PRIORITY[a.priority] - PRIORITY[b.priority]);
  const pending = s.consents.filter((c) => c.state === "pending");
  const today = TICKET_TREND[TICKET_TREND.length - 1];
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Support queue"
        lede={
          <Lede
            s={s}
            text="Customer Support Agent. Tickets, redacted diagnostics and customer-requested actions. Tenant content only through a live consent grant."
          />
        }
        actions={
          <Link href="/support" {...buttonProps({ variant: "primary" })}>
            Open the queue
          </Link>
        }
      />
      <KpiStrip label="Queue summary">
        <Kpi
          icon={Inbox}
          label="Open tickets"
          value={open.length}
          note={`${open.filter((t) => t.state === "new").length} new`}
          href="/support"
        />
        <Kpi
          label="Urgent"
          value={open.filter((t) => t.priority === "urgent").length}
          note="first in the queue"
          tone={open.some((t) => t.priority === "urgent") ? "danger" : undefined}
          href="/support"
        />
        <Kpi
          label="Waiting on customer"
          value={open.filter((t) => t.state === "waiting_on_customer").length}
          note="no action until they reply"
          href="/support"
        />
        <Kpi
          label="Consent pending"
          value={pending.length}
          note="the tenant decides"
          href="/access"
        />
        {today ? (
          <Kpi
            label="Resolved today"
            value={today.resolved}
            note={`${today.opened} opened · synthetic`}
          />
        ) : null}
      </KpiStrip>
      <div className="split">
        <ListPanel
          id="sup-q"
          title="Your queue"
          description="Most urgent first."
          items={open.map((t) => ({
            key: t.id,
            title: t.subject,
            sub: (
              <>
                <span className="mono">{t.id}</span> · {orgName(s, t.orgId)} · {t.priority} · opened{" "}
                {formatUtc(t.openedAt)}
              </>
            ),
            href: `/support?ticket=${t.id}`,
            tone:
              t.priority === "urgent"
                ? ("danger" as const)
                : t.priority === "high"
                  ? ("warning" as const)
                  : ("info" as const),
            trailing: <StateBadge state={t.state} />,
          }))}
          empty={{ title: "The queue is empty", body: "No open ticket." }}
        />
        <div className="stack">
          <ChartPanel
            id="sup-vol"
            title="Ticket volume"
            description="Opened and resolved per day, last 7 days."
          >
            <LineChart
              caption="Tickets opened and resolved per day, last 7 days (synthetic)"
              xLabels={TICKET_TREND.map((x) => x.day)}
              series={[
                { label: "Opened", values: TICKET_TREND.map((x) => x.opened) },
                { label: "Resolved", values: TICKET_TREND.map((x) => x.resolved), dashed: true },
              ]}
              unit="tickets"
              height={170}
            />
          </ChartPanel>
          <ListPanel
            id="sup-cns"
            title="Consent requests"
            items={[...s.consents].reverse().map((c) => ({
              key: c.id,
              title: c.scope,
              sub: (
                <>
                  <span className="mono">{c.id}</span> · {c.ticketId} · {orgName(s, c.orgId)}
                </>
              ),
              href: `/support?ticket=${c.ticketId}`,
              trailing: <StateBadge state={c.state} />,
            }))}
            empty={{ title: "No consent requests", body: "Request consent from a ticket." }}
          />
        </div>
      </div>
      <RecentAudit s={s} title="Your recent actions" />
    </div>
  );
}

/* Platform Auditor -------------------------------------------------------------------------- */

export function AuditorDashboard({ s }: { s: PreviewState }) {
  const denied = s.audit
    .filter((e) => e.outcome === "denied" || e.outcome === "refused")
    .sort((a, b) => b.seq - a.seq);
  const openApprovals = s.approvals.filter((a) => OPEN.has(a.state));
  const outcomes = Array.from(new Set(s.audit.map((e) => e.outcome)));
  const conflicts = s.staff.flatMap((p) =>
    p.roles.length > 1
      ? roleConflicts(p.roles.slice(0, -1), p.roles[p.roles.length - 1]!).map((c) => ({ p, c }))
      : [],
  );
  const multi = s.staff.filter((p) => p.roles.length > 1);
  return (
    <div className="stack">
      <PageHeader
        panelId="overview"
        title="Audit review"
        lede={
          <Lede
            s={s}
            text="Platform Auditor. Read-only review of the audit trail, grants and approvals. You hold no mutating role, and cannot."
          />
        }
        actions={
          <>
            <Link href="/audit" {...buttonProps({ variant: "primary" })}>
              Open the audit trail
            </Link>
            <Link href="/approvals" {...buttonProps({ variant: "secondary" })}>
              Approvals
            </Link>
          </>
        }
      />
      <KpiStrip label="Audit summary">
        <Kpi
          icon={FileClock}
          label="Audit records"
          value={s.audit.length}
          note="every decision, allowed or denied"
          href="/audit"
        />
        <Kpi
          label="Denied or refused"
          value={denied.length}
          note="attempts the matrix refused"
          tone={denied.length ? "warning" : undefined}
          href="/audit"
        />
        <Kpi
          label="Open approvals"
          value={openApprovals.length}
          note="proposed or in cooling-off"
          href="/approvals"
        />
        <Kpi
          label="Chain anchoring"
          value="Not anchored"
          note="external anchoring arrives with 3C"
          tone="warning"
          href="/audit"
        />
        <Kpi
          label="Role-pair conflicts"
          value={conflicts.length}
          note={`${multi.length} principals hold more than one role`}
          tone={conflicts.length ? "danger" : undefined}
          href="/staff"
        />
      </KpiStrip>
      <div className="split" data-side="left">
        <ChartPanel
          id="aud-out"
          title="Decisions by outcome"
          description="Count of audit records in the fixture snapshot, by outcome."
        >
          <BarList
            caption="Audit records by outcome"
            unit="records"
            items={outcomes
              .map((o) => ({
                label: o,
                value: s.audit.filter((e) => e.outcome === o).length,
                href: "/audit",
                tone:
                  o === "denied" || o === "refused" ? ("warning" as const) : ("accent" as const),
              }))
              .sort((a, b) => b.value - a.value)}
          />
        </ChartPanel>
        <ListPanel
          id="aud-den"
          title="Recent denials"
          description="Attempts refused by the matrix or the approval rules."
          items={denied.slice(0, 6).map((e) => ({
            key: e.id,
            title: e.action,
            sub: (
              <>
                {staffName(s, e.actorId)} · <span className="mono">{e.code}</span> ·{" "}
                {formatUtc(e.at)}
              </>
            ),
            href: `/audit/${e.id}`,
            tone: "warning" as const,
            trailing: (
              <span className="mono subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                {e.id}
              </span>
            ),
          }))}
          empty={{ title: "No denials", body: "Nothing was refused in this snapshot." }}
        />
      </div>
      <div className="split" data-even="true">
        <ListPanel
          id="aud-apr"
          title="Approvals ledger"
          description="Most recent first."
          items={[...s.approvals]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 6)
            .map((a) => ({
              key: a.id,
              title: a.title,
              sub: (
                <>
                  {CLASS_LABEL[a.cls]} · {staffName(s, a.proposerId)}
                  {a.approverId ? ` → ${staffName(s, a.approverId)}` : ""} ·{" "}
                  {a.mode === "single_operator" ? "single-operator" : "dual control"}
                </>
              ),
              href: `/approvals/${a.id}`,
              trailing: <StateBadge state={a.state} />,
            }))}
          empty={{ title: "No approvals", body: "No proposal exists." }}
        />
        <ListPanel
          id="aud-gr"
          title="Grants under review"
          description="Principals holding more than one role, checked against the role-pair rules."
          items={multi.map((p) => ({
            key: p.id,
            title: p.name,
            sub: p.roles.map((r) => ROLES[r].label).join(" + "),
            href: `/staff?focus=${p.id}`,
            tone: conflicts.some((c) => c.p.id === p.id) ? ("danger" as const) : undefined,
            trailing: (
              <StateBadge state={conflicts.some((c) => c.p.id === p.id) ? "conflict" : "allowed"} />
            ),
          }))}
          empty={{
            title: "No multi-role principals",
            body: "Every principal holds a single role.",
          }}
        />
      </div>
    </div>
  );
}
