"use client";

import { Construction, Pause, Play, Wrench } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Alert, Button, DataTable, EmptyState, Panel, PanelBody, PanelHeader, TextAreaField } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, ALLOCATION_SERIES, usePreviewState, WORKERS, type Outcome, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { Freshness, OutcomeAlert, PageHeader, ServiceNotice, StateBadge, StateGate, UnavailableReason } from "../../ui/kit";
import { staffName } from "../common";

/** A small synthetic line chart with a data table alternative. Values are fixtures, not measurements. */
function AllocationChart() {
  const w = 560;
  const h = 160;
  const pad = 24;
  const max = 100;
  const pts = ALLOCATION_SERIES.map((p, i) => {
    const x = pad + (i * (w - pad * 2)) / (ALLOCATION_SERIES.length - 1);
    const y = h - pad - (p.value / max) * (h - pad * 2);
    return { ...p, x, y };
  });
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1]!.x.toFixed(1)},${h - pad} L${pts[0]!.x.toFixed(1)},${h - pad} Z`;
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-labelledby="alloc-cap">
        {[0, 25, 50, 75, 100].map((v) => {
          const y = h - pad - (v / max) * (h - pad * 2);
          return (
            <g key={v}>
              <line className="grid-line" x1={pad} x2={w - pad} y1={y} y2={y} />
              <text x={2} y={y + 3}>{v}</text>
            </g>
          );
        })}
        <path className="area" d={area} />
        <path className="series" d={line} />
        {pts.filter((_, i) => i % 2 === 0).map((p) => (
          <text key={p.hour} x={p.x - 12} y={h - 6}>{p.hour}</text>
        ))}
      </svg>
      <figcaption id="alloc-cap" className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
        Allocated share of pool capacity, percent, 2-hour buckets over 24 h (UTC). Synthetic series, not a measurement.
      </figcaption>
      <details style={{ marginTop: "0.5rem" }}>
        <summary className="muted">Show the values as a table</summary>
        <DataTable caption="Synthetic allocation series">
          <thead>
            <tr>
              <th scope="col">Bucket (UTC)</th>
              <th scope="col">Allocated (%)</th>
            </tr>
          </thead>
          <tbody>
            {ALLOCATION_SERIES.map((p) => (
              <tr key={p.hour}>
                <td className="tabular">{p.hour}</td>
                <td className="tabular">{p.value}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </details>
    </figure>
  );
}

function MaintenanceButton({ s, scope, incidentId }: { s: PreviewState; scope: string; incidentId?: string }) {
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
            summary: <p>New work is not scheduled on {scope} while maintenance is on. Running work is not stopped by this action. Turning it off later is routine (row 46).</p>,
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

export function InfrastructureScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  const [ended, setEnded] = useState<Outcome | null>(null);
  if (!s) return null;
  const me = actorOf(s);
  const cordon = decideInitiate(me, 17);
  const uncordon = decideInitiate(me, 18);
  const endMaint = decideInitiate(me, 46);
  return (
    <div className="stack">
      <PageHeader
        panelId="infrastructure"
        title="Infrastructure"
        lede="Pools, workers, incidents and maintenance for managed execution. Capacity changes follow the matrix: lowering is protective (class A), raising needs a second approver (class B)."
        actions={<Link href="/configuration/managed.spending.limit.platform">Spending limit and ceilings</Link>}
      />
      <ServiceNotice panelId="infrastructure" />

      <Panel aria-labelledby="pools-t">
        <PanelHeader id="pools-t" title="Pools" description="Advertised allocation only; host overhead is not shown. CPU is not overcommitted; memory never is." />
        {!cordon.ok || !uncordon.ok ? (
          <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}>
            <UnavailableReason id="pool-reason">
              {[!cordon.ok ? cordon.message : null, !uncordon.ok ? uncordon.message : null].filter(Boolean).join(" ")} Pressing a locked control records the refused attempt.
            </UnavailableReason>
          </div>
        ) : null}
        <StateGate label="pools" emptyTitle="No pools" emptyBody="No pool is registered. Managed execution has no capacity.">
          <DataTable caption="Worker pools">
            <thead>
              <tr>
                <th scope="col">Pool</th>
                <th scope="col">Architecture and profile</th>
                <th scope="col">Workers (ready / total)</th>
                <th scope="col">Ceiling</th>
                <th scope="col">State</th>
                <th scope="col"><span className="af-sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {s.pools.map((p) => (
                <tr key={p.id}>
                  <td className="mono" style={{ whiteSpace: "nowrap" }}>{p.id}<span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>{p.region}</span></td>
                  <td>{p.arch} · {p.profile}</td>
                  <td className="tabular" style={{ minWidth: "9rem" }}>
                    {p.ready} / {p.workers}
                    <span className="meter" style={{ marginTop: 4 }} aria-hidden="true"><span style={{ width: `${p.ceiling ? (p.workers / p.ceiling) * 100 : 0}%` }} /></span>
                    {p.workers === 0 ? <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>zero workers (a real value, not missing)</span> : null}
                  </td>
                  <td className="tabular" style={{ whiteSpace: "nowrap" }}>{p.ceiling} workers</td>
                  <td><StateBadge state={p.cordoned ? "cordoned" : p.draining ? "draining" : "active"} /></td>
                  <td>
                    {p.cordoned ? (
                      <GuardedButton
                        showReason={false}
                        decision={uncordon}
                        attempt={() => actions.attempt(`Remove cordon from ${p.id}`, 18, p.id)}
                        onAllowed={() =>
                          dlg.open({ title: `Remove the cordon from ${p.id}`, cls: "routine", row: 18, summary: <p>Scheduling resumes within the approved ceiling.</p>, change: [{ field: "Cordon", before: "on", after: "off" }], confirmLabel: "Remove cordon", run: (reason) => actions.uncordonPool(p.id, reason || "Cordon no longer needed.") })
                        }
                      >
                        <Play size={14} aria-hidden="true" /> Uncordon
                      </GuardedButton>
                    ) : (
                      <GuardedButton
                        showReason={false}
                        decision={cordon}
                        attempt={() => actions.attempt(`Cordon ${p.id}`, 17, p.id)}
                        onAllowed={() =>
                          dlg.open({ title: `Cordon ${p.id}`, cls: "A", row: 17, destructive: true, summary: <p>No new work is scheduled on this pool. Running work continues; draining is a separate step.</p>, change: [{ field: "Cordon", before: "off", after: "on" }], confirmLabel: "Cordon pool", run: (reason) => actions.cordonPool(p.id, reason) })
                        }
                      >
                        <Pause size={14} aria-hidden="true" /> Cordon
                      </GuardedButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </StateGate>
      </Panel>

      <div className="split">
        <Panel aria-labelledby="alloc-t">
          <PanelHeader id="alloc-t" title="Allocation, last 24 h" description="Synthetic. The integrated console reads this from monitoring (Phase 10A) and shows its freshness." />
          <PanelBody>
            <StateGate label="the allocation series" emptyTitle="No samples in this window" emptyBody="Nothing was allocated, or no sample was collected; the two are distinguished by the monitoring source.">
              <AllocationChart />
              <Freshness window="24 h, 2 h buckets" />
            </StateGate>
          </PanelBody>
        </Panel>
        <Panel aria-labelledby="workers-t">
          <PanelHeader id="workers-t" title="Workers" description="Identity comes from verified enrollment, never from what a worker reports about itself." />
          <ul className="row-list" aria-label="Workers">
            {WORKERS.map((w) => (
              <li key={w.id} className="row-link" style={{ cursor: "default" }}>
                <span className="row-main">
                  <span className="row-title block mono">{w.id}</span>
                  <span className="row-sub block">enrollment {w.enrollment} · collector {w.collector} · heartbeat {w.heartbeat}</span>
                </span>
                <StateBadge state={w.collector === "unknown" ? "unknown" : w.state} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="split" data-even="true">
        <Panel aria-labelledby="inc-t">
          <PanelHeader id="inc-t" title="Operational incidents" description="Timeline, notes and status. Status incidents are routine (row 46)." />
          {s.incidents.length === 0 ? (
            <EmptyState title="No incidents" headingLevel={3}>Nothing is open.</EmptyState>
          ) : (
            <ul className="row-list" aria-label="Incidents">
              {s.incidents.map((i) => (
                <li key={i.id}>
                  <Link href={`/infrastructure/incidents/${i.id}`} className="row-link">
                    <span className="prio" data-tone={i.state === "resolved" ? "neutral" : i.severity === "sev1" ? "danger" : "warning"} aria-hidden="true" />
                    <span className="row-main">
                      <span className="row-title block">{i.title}</span>
                      <span className="row-sub block"><span className="mono">{i.id}</span> · opened {formatUtc(i.openedAt)} · {i.pool}</span>
                    </span>
                    <StateBadge state={i.severity} />
                    <StateBadge state={i.state} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel aria-labelledby="mnt-t">
          <PanelHeader id="mnt-t" title="Maintenance" description="Turning maintenance on is class A (row 45); turning it off is routine (row 46)." actions={<MaintenanceButton s={s} scope="pool-arm64-std-a" />} />
          {s.maintenance.length === 0 ? (
            <EmptyState icon={<Wrench size={20} />} title="No maintenance windows" headingLevel={3}>None requested.</EmptyState>
          ) : (
            <ul className="row-list" aria-label="Maintenance windows">
              {[...s.maintenance].reverse().map((m) => (
                <li key={m.id} className="row-link" style={{ cursor: "default" }}>
                  <span className="row-main">
                    <span className="row-title block"><span className="mono">{m.id}</span> · {m.scope}</span>
                    <span className="row-sub block">{staffName(s, m.requestedBy)} · {formatUtc(m.at)} · {m.reason}</span>
                  </span>
                  <StateBadge state={m.state} />
                  {m.state === "active" ? (
                    <GuardedButton decision={endMaint} attempt={() => actions.attempt(`Maintenance mode off (${m.id})`, 46, m.id)} onAllowed={() => setEnded(actions.endMaintenance(m.id))}>
                      End
                    </GuardedButton>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {ended ? <div style={{ padding: "0 var(--af-panel-padding) var(--af-panel-padding)" }}><OutcomeAlert outcome={ended} /></div> : null}
        </Panel>
      </div>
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
      <EmptyState title="Incident not found" headingLevel={1} actions={<Link href="/infrastructure">Infrastructure</Link>}>
        There is no incident {id} in the preview data.
      </EmptyState>
    );
  }
  const me = actorOf(s);
  const status = decideInitiate(me, 46);
  const noteErr = note.trim().length < 4 ? "Write a short note (at least 4 characters)." : undefined;
  return (
    <div className="stack">
      <PageHeader
        panelId="infrastructure"
        eyebrow={<span className="mono">{inc.id}</span>}
        title={inc.title}
        lede={`Opened ${formatUtc(inc.openedAt)} on ${inc.pool}.`}
        actions={<><StateBadge state={inc.severity} /> <StateBadge state={inc.state} /></>}
      />
      <div className="split">
        <Panel aria-labelledby="tl-t">
          <PanelHeader id="tl-t" title="Timeline" description="Times in UTC. Detection events are synthetic." />
          <ol className="timeline">
            {inc.timeline.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                <span className="node" data-kind={e.kind} aria-hidden="true" />
                <div>
                  <p className="font-medium">{e.text}</p>
                  <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                    {formatUtc(e.at)} · {e.actorId ? staffName(s, e.actorId) : "alert rule"} · {e.kind}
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
                <TextAreaField label="Add a note" value={note} onChange={(e) => setNote(e.target.value)} error={touched ? noteErr : undefined} hint="Operational metadata only. Never paste tenant content or secrets." rows={3} />
                <div className="actions" style={{ marginTop: "0.5rem" }}>
                  {status.ok ? (
                    <Button type="submit" size="sm">Add note</Button>
                  ) : (
                    <GuardedButton decision={status} attempt={() => actions.attempt(`Incident note on ${inc.id}`, 46, inc.id)} onAllowed={() => undefined}>
                      Add note
                    </GuardedButton>
                  )}
                </div>
              </form>
              <div className="actions">
                {inc.state === "investigating" ? (
                  <GuardedButton decision={status} showReason={false} attempt={() => actions.attempt(`Mark ${inc.id} mitigated`, 46, inc.id)} onAllowed={() => setOutcome(actions.setIncidentState(inc.id, "mitigated"))}>
                    Mark mitigated
                  </GuardedButton>
                ) : null}
                {inc.state !== "resolved" ? (
                  <GuardedButton decision={status} showReason={false} attempt={() => actions.attempt(`Resolve ${inc.id}`, 46, inc.id)} onAllowed={() => setOutcome(actions.setIncidentState(inc.id, "resolved"))}>
                    Resolve
                  </GuardedButton>
                ) : null}
                <MaintenanceButton s={s} scope={inc.pool} incidentId={inc.id} />
              </div>
              <OutcomeAlert outcome={outcome} />
            </PanelBody>
          </Panel>
          <Alert tone="info" title="Coverage">
            A gap in collector heartbeats is recorded as a coverage gap for the affected window. The console reports it; it never fills it in.
          </Alert>
        </div>
      </div>
    </div>
  );
}
