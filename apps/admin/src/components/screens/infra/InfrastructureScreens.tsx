"use client";

import { Activity, Construction, Gauge, Server, Siren, Wrench } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  Alert,
  Button,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  TextAreaField,
} from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import {
  actions,
  actorOf,
  ALLOCATION_SERIES,
  usePreviewState,
  WORKERS,
  type Outcome,
  type PreviewState,
} from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { LineChart } from "../../ui/charts";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { GuardedButton } from "../../ui/Guarded";
import { toastOutcome } from "../../ui/Toaster";
import {
  Freshness,
  Kpi,
  KpiStrip,
  OutcomeAlert,
  PageHeader,
  ServiceNotice,
  StateBadge,
  StateGate,
  SyntheticTag,
  UnavailableReason,
} from "../../ui/kit";
import { staffName } from "../common";
import { Meter } from "../home/parts";

type Pool = PreviewState["pools"][number];
type Worker = (typeof WORKERS)[number];

function MaintenanceButton({
  s,
  scope,
  incidentId,
}: {
  s: PreviewState;
  scope: string;
  incidentId?: string;
}) {
  const me = actorOf(s);
  const dlg = useActionDialog();
  return (
    <>
      <GuardedButton
        decision={decideInitiate(me, 45)}
        attempt={() => actions.attempt(`Maintenance mode on for ${scope}`, 45, scope)}
        onAllowed={() =>
          dlg.open({
            title: `Turn on maintenance mode for ${scope}`,
            cls: "A",
            row: 45,
            destructive: true,
            summary: (
              <p>
                New work is not scheduled on {scope} while maintenance is on. Running work is not
                stopped by this action. Turning it off later is routine (row 46).
              </p>
            ),
            change: [{ field: "Maintenance", before: "off", after: "on" }],
            confirmLabel: "Turn on maintenance",
            run: (reason) => actions.requestMaintenance(scope, reason, incidentId),
          })
        }
      >
        <Construction size={14} aria-hidden="true" /> Maintenance on
      </GuardedButton>
      {dlg.element}
    </>
  );
}

function poolState(p: Pool) {
  return p.cordoned ? "cordoned" : p.draining ? "draining" : "active";
}

export function InfrastructureScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  const [ended, setEnded] = useState<Outcome | null>(null);
  if (!s) return null;
  const me = actorOf(s);
  const cordon = decideInitiate(me, 17);
  const uncordon = decideInitiate(me, 18);
  const endMaint = decideInitiate(me, 46);
  const ready = s.pools.reduce((n, p) => n + p.ready, 0);
  const total = s.pools.reduce((n, p) => n + p.workers, 0);
  const ceiling = s.pools.reduce((n, p) => n + p.ceiling, 0);
  const cordoned = s.pools.filter((p) => p.cordoned).length;
  const openIncidents = s.incidents.filter((i) => i.state !== "resolved");
  const activeMaint = s.maintenance.filter((m) => m.state === "active").length;
  const noHeartbeat = WORKERS.filter(
    (w) => w.collector === "unknown" || w.collector === "degraded",
  ).length;
  const now = ALLOCATION_SERIES[ALLOCATION_SERIES.length - 1]!;

  const openCordon = (p: Pool) =>
    dlg.open({
      title: `Cordon ${p.id}`,
      cls: "A",
      row: 17,
      destructive: true,
      summary: (
        <p>
          No new work is scheduled on this pool. Running work continues; draining is a separate
          step.
        </p>
      ),
      change: [{ field: "Cordon", before: "off", after: "on" }],
      confirmLabel: "Cordon pool",
      run: (reason) => actions.cordonPool(p.id, reason),
    });
  const openUncordon = (p: Pool) =>
    dlg.open({
      title: `Remove the cordon from ${p.id}`,
      cls: "routine",
      row: 18,
      summary: <p>Scheduling resumes within the approved ceiling.</p>,
      change: [{ field: "Cordon", before: "on", after: "off" }],
      confirmLabel: "Remove cordon",
      run: (reason) => actions.uncordonPool(p.id, reason || "Cordon no longer needed."),
    });

  const poolColumns: GridColumn<Pool>[] = [
    {
      id: "pool",
      header: "Pool",
      sort: (p) => p.id,
      nowrap: true,
      cell: (p) => (
        <span className="block">
          <span className="mono">{p.id}</span>
          <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>
            {p.region}
          </span>
        </span>
      ),
    },
    {
      id: "profile",
      header: "Architecture and profile",
      sort: (p) => `${p.arch} ${p.profile}`,
      cell: (p) => `${p.arch} · ${p.profile}`,
    },
    {
      id: "workers",
      header: "Ready / total",
      sort: (p) => p.workers,
      minWidth: "9rem",
      cell: (p) => (
        <span className="block tabular">
          {p.ready} / {p.workers}
          <span className="block" style={{ marginTop: 4 }}>
            <Meter
              value={p.workers}
              max={p.ceiling}
              label={`${p.id}: ${p.workers} of ${p.ceiling} workers`}
              tone={p.ceiling && p.workers / p.ceiling > 0.85 ? "warning" : undefined}
            />
          </span>
          {p.workers === 0 ? (
            <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>
              zero workers (a real value, not missing)
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "ceiling",
      header: "Ceiling",
      sort: (p) => p.ceiling,
      align: "end",
      nowrap: true,
      cell: (p) => <span className="tabular">{p.ceiling} workers</span>,
    },
    {
      id: "state",
      header: "State",
      sort: (p) => poolState(p),
      cell: (p) => <StateBadge state={poolState(p)} />,
    },
  ];

  const workerColumns: GridColumn<Worker>[] = [
    {
      id: "id",
      header: "Worker",
      sort: (w) => w.id,
      nowrap: true,
      cell: (w) => <CopyValue value={w.id} label="worker ID" />,
    },
    {
      id: "pool",
      header: "Pool",
      sort: (w) => w.pool,
      nowrap: true,
      cell: (w) => (
        <span className="mono" style={{ fontSize: "var(--af-text-xs)" }}>
          {w.pool}
        </span>
      ),
    },
    {
      id: "enrollment",
      header: "Enrollment",
      sort: (w) => w.enrollment,
      cell: (w) => <StateBadge state={w.enrollment} />,
    },
    {
      id: "collector",
      header: "Collector",
      sort: (w) => w.collector,
      cell: (w) => <StateBadge state={w.collector} />,
    },
    {
      id: "heartbeat",
      header: "Heartbeat",
      nowrap: true,
      cell: (w) => <span className="tabular">{w.heartbeat}</span>,
    },
    {
      id: "state",
      header: "State",
      sort: (w) => w.state,
      cell: (w) => <StateBadge state={w.collector === "unknown" ? "unknown" : w.state} />,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        panelId="infrastructure"
        title="Infrastructure"
        lede="Pools, workers, incidents and maintenance for managed execution. Lowering capacity is protective (class A); raising it needs a second approver (class B)."
        actions={
          <Link href="/configuration/managed.spending.limit.platform">
            Spending limit and ceilings
          </Link>
        }
      />
      <ServiceNotice panelId="infrastructure" />

      <KpiStrip label="Infrastructure summary (synthetic)">
        <Kpi
          icon={Server}
          label="Workers ready"
          value={`${ready} / ${total}`}
          note={`ceilings total ${ceiling}`}
        />
        <Kpi
          icon={Gauge}
          label="Allocated now"
          value={now.value}
          unit="%"
          note={`bucket ${now.hour} UTC`}
        />
        <Kpi
          icon={Activity}
          label="Collector gaps"
          value={noHeartbeat}
          note="degraded or no heartbeat"
          tone={noHeartbeat ? "warning" : undefined}
        />
        <Kpi
          icon={Siren}
          label="Open incidents"
          value={openIncidents.length}
          note={openIncidents.some((i) => i.severity === "sev1") ? "includes sev1" : "no sev1"}
          tone={
            openIncidents.some((i) => i.severity === "sev1")
              ? "danger"
              : openIncidents.length
                ? "warning"
                : undefined
          }
        />
        <Kpi
          icon={Wrench}
          label="Maintenance"
          value={activeMaint}
          note={
            cordoned ? `${cordoned} pool${cordoned > 1 ? "s" : ""} cordoned` : "no pool cordoned"
          }
        />
      </KpiStrip>

      <Panel aria-labelledby="pools-t" className="panel-flush">
        <PanelHeader
          id="pools-t"
          title="Pools"
          description="Advertised allocation only; host overhead is not shown. CPU is not overcommitted; memory never is."
          actions={<SyntheticTag />}
        />
        {!cordon.ok || !uncordon.ok ? (
          <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}>
            <UnavailableReason id="pool-reason">
              {[!cordon.ok ? cordon.message : null, !uncordon.ok ? uncordon.message : null]
                .filter(Boolean)
                .join(" ")}{" "}
              Choosing a locked action records the refused attempt.
            </UnavailableReason>
          </div>
        ) : null}
        <DataGrid
          caption="Worker pools"
          rows={s.pools}
          columns={poolColumns}
          rowKey={(p) => p.id}
          searchText={(p) => `${p.id} ${p.region} ${p.arch} ${p.profile}`}
          searchPlaceholder="Search pools"
          filters={[
            {
              id: "state",
              label: "State",
              options: ["active", "cordoned", "draining"].map((v) => ({ value: v, label: v })),
              test: (p, v) => poolState(p) === v,
            },
            {
              id: "arch",
              label: "Architecture",
              options: Array.from(new Set(s.pools.map((p) => p.arch))).map((v) => ({
                value: v,
                label: v,
              })),
              test: (p, v) => p.arch === v,
            },
          ]}
          rowActions={(p) => [
            p.cordoned
              ? {
                  label: uncordon.ok ? "Remove cordon" : "Remove cordon (not permitted)",
                  onSelect: () =>
                    uncordon.ok
                      ? openUncordon(p)
                      : toastOutcome(
                          actions.attempt(`Remove cordon from ${p.id}`, 18, p.id),
                          "Refused",
                        ),
                }
              : {
                  label: cordon.ok ? "Cordon" : "Cordon (not permitted)",
                  danger: true,
                  onSelect: () =>
                    cordon.ok
                      ? openCordon(p)
                      : toastOutcome(actions.attempt(`Cordon ${p.id}`, 17, p.id), "Refused"),
                },
            { label: "Change ceiling", href: "/configuration?q=ceiling" },
          ]}
          rowTone={(p) => (p.cordoned ? "warning" : undefined)}
          stateLabel="pools"
          empty={{
            title: "No pools",
            body: "No pool is registered. Managed execution has no capacity.",
          }}
        />
      </Panel>

      <div className="split">
        <Panel aria-labelledby="alloc-t">
          <PanelHeader
            id="alloc-t"
            title="Allocation, last 24 h"
            description="The integrated console reads this from monitoring (Phase 10A) and shows its freshness."
            actions={<SyntheticTag />}
          />
          <div className="chart-body">
            <StateGate
              label="the allocation series"
              emptyTitle="No samples in this window"
              emptyBody="Nothing was allocated, or no sample was collected; the monitoring source distinguishes the two."
            >
              <LineChart
                caption="Allocated share of pool ceilings, percent, 2-hour buckets over 24 h, UTC (synthetic, not a measurement)"
                xLabels={ALLOCATION_SERIES.map((x) => x.hour)}
                series={[{ label: "Allocated", values: ALLOCATION_SERIES.map((x) => x.value) }]}
                unit="%"
                yMax={100}
                format={(v) => `${v}%`}
              />
              <Freshness window="24 h, 2 h buckets" />
            </StateGate>
          </div>
        </Panel>
        <Panel aria-labelledby="inc-t">
          <PanelHeader
            id="inc-t"
            title="Operational incidents"
            description="Status, notes and resolution are routine (row 46)."
          />
          {s.incidents.length === 0 ? (
            <EmptyState title="No incidents" headingLevel={3}>
              Nothing is open.
            </EmptyState>
          ) : (
            <ul className="row-list" aria-label="Incidents">
              {s.incidents.map((i) => (
                <li key={i.id}>
                  <Link href={`/infrastructure/incidents/${i.id}`} className="row-link">
                    <span
                      className="prio"
                      data-tone={
                        i.state === "resolved"
                          ? "neutral"
                          : i.severity === "sev1"
                            ? "danger"
                            : "warning"
                      }
                      aria-hidden="true"
                    />
                    <span className="row-main">
                      <span className="row-title block">{i.title}</span>
                      <span className="row-sub block">
                        <span className="mono">{i.id}</span> · opened {formatUtc(i.openedAt)} ·{" "}
                        {i.pool}
                      </span>
                    </span>
                    <StateBadge state={i.severity} />
                    <StateBadge state={i.state} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel aria-labelledby="workers-t" className="panel-flush">
        <PanelHeader
          id="workers-t"
          title="Workers"
          description="Identity comes from verified enrollment, never from what a worker reports about itself."
          actions={<SyntheticTag />}
        />
        <DataGrid
          caption="Workers"
          rows={WORKERS}
          columns={workerColumns}
          rowKey={(w) => w.id}
          searchText={(w) => `${w.id} ${w.pool}`}
          searchPlaceholder="Search workers"
          filters={[
            {
              id: "pool",
              label: "Pool",
              options: Array.from(new Set(WORKERS.map((w) => w.pool))).map((v) => ({
                value: v,
                label: v,
              })),
              test: (w, v) => w.pool === v,
            },
            {
              id: "collector",
              label: "Collector",
              options: Array.from(new Set(WORKERS.map((w) => w.collector))).map((v) => ({
                value: v,
                label: v,
              })),
              test: (w, v) => w.collector === v,
            },
          ]}
          rowTone={(w) =>
            w.collector === "unknown"
              ? "danger"
              : w.collector === "degraded" || w.enrollment !== "verified"
                ? "warning"
                : undefined
          }
          stateLabel="workers"
          empty={{
            title: "No workers",
            body: "No worker is enrolled. Warm capacity starts at zero.",
          }}
        />
      </Panel>

      <Panel aria-labelledby="mnt-t">
        <PanelHeader
          id="mnt-t"
          title="Maintenance"
          description="Turning maintenance on is class A (row 45); turning it off is routine (row 46)."
          actions={s.pools[0] ? <MaintenanceButton s={s} scope={s.pools[0].id} /> : undefined}
        />
        {s.maintenance.length === 0 ? (
          <EmptyState icon={<Wrench size={20} />} title="No maintenance windows" headingLevel={3}>
            None requested.
          </EmptyState>
        ) : (
          <ul className="row-list" aria-label="Maintenance windows">
            {[...s.maintenance].reverse().map((m) => (
              <li key={m.id} className="row-link" style={{ cursor: "default" }}>
                <span className="row-main">
                  <span className="row-title block">
                    <span className="mono">{m.id}</span> · {m.scope}
                  </span>
                  <span className="row-sub block">
                    {staffName(s, m.requestedBy)} · {formatUtc(m.at)} · {m.reason}
                  </span>
                </span>
                <StateBadge state={m.state} />
                {m.state === "active" ? (
                  <GuardedButton
                    decision={endMaint}
                    attempt={() => actions.attempt(`Maintenance mode off (${m.id})`, 46, m.id)}
                    onAllowed={() => setEnded(actions.endMaintenance(m.id))}
                  >
                    End
                  </GuardedButton>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {ended ? (
          <div style={{ padding: "0 var(--af-panel-padding) var(--af-panel-padding)" }}>
            <OutcomeAlert outcome={ended} />
          </div>
        ) : null}
      </Panel>
      {dlg.element}
    </div>
  );
}

export function IncidentDetail({ id }: { id: string }) {
  const s = usePreviewState();
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  if (!s) return null;
  const inc = s.incidents.find((i) => i.id === id);
  if (!inc) {
    return (
      <EmptyState
        title="Incident not found"
        headingLevel={1}
        actions={<Link href="/infrastructure">Infrastructure</Link>}
      >
        There is no incident {id} in the preview data.
      </EmptyState>
    );
  }
  const me = actorOf(s);
  const status = decideInitiate(me, 46);
  const noteErr =
    note.trim().length < 4 ? "Write a short note (at least 4 characters)." : undefined;
  return (
    <div className="stack">
      <PageHeader
        panelId="infrastructure"
        eyebrow={<CopyValue value={inc.id} label="incident ID" />}
        title={inc.title}
        lede={`Opened ${formatUtc(inc.openedAt)} on ${inc.pool}.`}
        actions={
          <>
            <StateBadge state={inc.severity} /> <StateBadge state={inc.state} />
          </>
        }
      />
      <div className="split">
        <Panel aria-labelledby="tl-t">
          <PanelHeader
            id="tl-t"
            title="Timeline"
            description="Times in UTC. Detection events are synthetic."
          />
          <ol className="timeline">
            {inc.timeline.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                <span className="node" data-kind={e.kind} aria-hidden="true" />
                <div>
                  <p className="font-medium">{e.text}</p>
                  <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                    {formatUtc(e.at)} · {e.actorId ? staffName(s, e.actorId) : "alert rule"} ·{" "}
                    {e.kind}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>
        <div className="stack">
          <Panel aria-labelledby="resp-t">
            <PanelHeader id="resp-t" title="Respond" />
            <PanelBody className="stack" style={{ gap: "0.75rem" }}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setTouched(true);
                  if (noteErr) return;
                  setOutcome(actions.addIncidentNote(inc.id, note.trim()));
                  setNote("");
                  setTouched(false);
                }}
              >
                <TextAreaField
                  label="Add a note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  error={touched ? noteErr : undefined}
                  hint="Operational metadata only. Never paste tenant content or secrets."
                  rows={3}
                />
                <div className="actions" style={{ marginTop: "0.5rem" }}>
                  {status.ok ? (
                    <Button type="submit" size="sm">
                      Add note
                    </Button>
                  ) : (
                    <GuardedButton
                      decision={status}
                      attempt={() => actions.attempt(`Incident note on ${inc.id}`, 46, inc.id)}
                      onAllowed={() => undefined}
                    >
                      Add note
                    </GuardedButton>
                  )}
                </div>
              </form>
              <div className="actions">
                {inc.state === "investigating" ? (
                  <GuardedButton
                    decision={status}
                    showReason={false}
                    attempt={() => actions.attempt(`Mark ${inc.id} mitigated`, 46, inc.id)}
                    onAllowed={() => setOutcome(actions.setIncidentState(inc.id, "mitigated"))}
                  >
                    Mark mitigated
                  </GuardedButton>
                ) : null}
                {inc.state !== "resolved" ? (
                  <GuardedButton
                    decision={status}
                    showReason={false}
                    attempt={() => actions.attempt(`Resolve ${inc.id}`, 46, inc.id)}
                    onAllowed={() => setOutcome(actions.setIncidentState(inc.id, "resolved"))}
                  >
                    Resolve
                  </GuardedButton>
                ) : null}
                <MaintenanceButton s={s} scope={inc.pool} incidentId={inc.id} />
              </div>
              <OutcomeAlert outcome={outcome} />
            </PanelBody>
          </Panel>
          <Alert tone="info" title="Coverage">
            A gap in collector heartbeats is recorded as a coverage gap for the affected window. The
            console reports it; it never fills it in.
          </Alert>
        </div>
      </div>
    </div>
  );
}
