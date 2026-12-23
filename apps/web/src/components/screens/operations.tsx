"use client";

import { Activity, Rocket, RotateCcw, ScrollText } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  SegmentedControl,
  TextAreaField,
} from "@agentforge/ui/react";
import { formatDate } from "@/lib/format";
import { useOrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { Deployment, LogLine, MetricPanel, TimeRange } from "@/preview/types";
import {
  DetailList,
  FilterSelect,
  NoResults,
  NotInOrg,
  PageHeader,
  ResultCount,
  SearchBox,
  Sim,
  Status,
  Time,
  Toolbar,
} from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { ListRow, Pager, usePaged } from "./shared";

/* Deployments ------------------------------------------------------------------------------- */

export function Deployments({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [env, setEnv] = useState("all");
  const [status, setStatus] = useState<"all" | Deployment["status"]>("all");
  const all = [...ctx.scoped.deployments].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const rows = all.filter(
    (d) => (env === "all" || d.environmentId === env) && (status === "all" || d.status === status),
  );
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader
        title="Deployments"
        lede="What was deployed where, by whom, and how it went."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<Rocket size={22} />} title="No deployments yet">
              Deployments appear once a project ships to an environment.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <FilterSelect
                label="Environment"
                value={env}
                onChange={setEnv}
                options={[
                  { value: "all", label: "All environments" },
                  ...ctx.scoped.environments.map((e) => ({ value: e.id, label: e.name })),
                ]}
              />
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "all", label: "All" },
                  { value: "succeeded", label: "Succeeded" },
                  { value: "in_progress", label: "In progress" },
                  { value: "failed", label: "Failed" },
                  { value: "rolled_back", label: "Rolled back" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="deployments" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setEnv("all");
                  setStatus("all");
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((d) => {
                const e = ctx.scoped.environments.find((x) => x.id === d.environmentId);
                return (
                  <ListRow
                    key={d.id}
                    href={ctx.href(`deployments/${d.id}`)}
                    title={
                      <>
                        <span className="af-mono subtle">{d.id.toUpperCase()}</span> {d.version}
                      </>
                    }
                    aside={<Status value={d.status} />}
                    meta={
                      <>
                        <span>{e?.name ?? "Unknown environment"}</span>
                        <span aria-hidden="true">·</span>
                        <span className="af-mono">{d.commit.slice(0, 7)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{d.triggeredBy}</span>
                        <span aria-hidden="true">·</span>
                        <Time iso={d.startedAt} now={ctx.data.now} />
                        {d.simulated ? <Sim /> : null}
                      </>
                    }
                  />
                );
              })}
            </ul>
          )}
          <Pager {...paged} label="Deployments" />
        </Panel>
      )}
    </div>
  );
}

export function DeploymentDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const dep = ctx.scoped.deployments.find((d) => d.id === params.deployment);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  if (!dep) return <NotInOrg kind="Deployment" back="deployments" backLabel="All deployments" />;
  const env = ctx.scoped.environments.find((e) => e.id === dep.environmentId);
  const previous = ctx.scoped.deployments.find(
    (d) =>
      d.environmentId === dep.environmentId &&
      d.status === "succeeded" &&
      d.id !== dep.id &&
      d.startedAt < dep.startedAt,
  );
  const canRollback =
    ctx.can("deployments.rollback") &&
    (dep.status === "succeeded" || dep.status === "failed") &&
    !!previous;
  const duration = dep.finishedAt
    ? Math.round((Date.parse(dep.finishedAt) - Date.parse(dep.startedAt)) / 60000)
    : null;

  function confirmRollback() {
    if (reason.trim().length < 10) {
      setError("Give a reason of at least 10 characters. It is recorded with the rollback.");
      document.getElementById("rollback-reason")?.focus();
      return;
    }
    const id = store.simulateRollback(dep!.id, reason.trim());
    setOpen(false);
    setReason("");
    if (id) router.push(ctx.href(`deployments/${id}`));
  }

  return (
    <div className="stack">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{dep.id.toUpperCase()}</span> {dep.version}
          </>
        }
        lede={env ? `${env.name} · ${env.region}` : undefined}
        actions={
          <>
            {env ? (
              <Link
                className="af-btn"
                data-variant="secondary"
                href={ctx.href(`logs?env=${env.id}`)}
              >
                <ScrollText size={16} aria-hidden="true" /> Logs
              </Link>
            ) : null}
            {env ? (
              <Link
                className="af-btn"
                data-variant="secondary"
                href={ctx.href(`monitoring?env=${env.id}`)}
              >
                <Activity size={16} aria-hidden="true" /> Monitoring
              </Link>
            ) : null}
            {canRollback ? (
              <Button variant="danger" onClick={() => setOpen(true)}>
                <RotateCcw size={16} aria-hidden="true" /> Roll back…
              </Button>
            ) : null}
          </>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={dep.status} />
        {dep.simulated ? <Sim>Simulated rollback record</Sim> : null}
        {env?.protected ? <Badge tone="warning">Protected environment</Badge> : null}
      </div>
      {dep.status === "failed" ? (
        <Alert tone="danger" title="The deployment failed">
          {dep.notes || "Health checks did not pass."} The previous version kept running.
        </Alert>
      ) : null}
      {dep.status === "in_progress" ? (
        <Alert tone="info" title="In progress">
          The rollout has started and has not reported a result yet.
        </Alert>
      ) : null}
      <div className="split">
        <Panel>
          <PanelHeader title="Details" />
          <PanelBody>
            <DetailList
              items={[
                {
                  term: "Environment",
                  value: env ? (
                    <Link href={ctx.href(`environments/${env.id}`)}>{env.name}</Link>
                  ) : (
                    "Unknown"
                  ),
                },
                { term: "Commit", value: <span className="af-mono">{dep.commit}</span> },
                {
                  term: "Started",
                  value: <time dateTime={dep.startedAt}>{formatDate(dep.startedAt)}</time>,
                },
                {
                  term: "Duration",
                  value: duration === null ? "Still running" : `${duration} min`,
                },
                { term: "Triggered by", value: dep.triggeredBy },
                {
                  term: "Change",
                  value: dep.changeId ? (
                    <Link href={ctx.href(`changes/${dep.changeId}`)}>
                      {dep.changeId.toUpperCase()}
                    </Link>
                  ) : (
                    "None recorded"
                  ),
                },
                { term: "Notes", value: dep.notes || "None" },
              ]}
            />
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="Rollback" />
          <PanelBody>
            {previous ? (
              <p style={{ marginTop: 0 }}>
                The last successful version in this environment before this one is{" "}
                <strong>{previous.version}</strong> (
                <span className="af-mono">{previous.commit.slice(0, 7)}</span>).
              </p>
            ) : (
              <p className="muted" style={{ marginTop: 0 }}>
                No earlier successful deployment exists here, so there is nothing to roll back to.
              </p>
            )}
            {!ctx.can("deployments.rollback") ? (
              <p className="text-sm muted">Owners and admins can roll back.</p>
            ) : null}
            <p className="text-xs subtle" style={{ marginBottom: 0 }}>
              In the product, a rollback promotes the earlier signed artifact by its digest and
              needs the environment’s approval.
            </p>
          </PanelBody>
        </Panel>
      </div>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError(undefined);
        }}
        titleId="rollback-title"
        actions={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmRollback}>
              Record rollback (simulated)
            </Button>
          </>
        }
      >
        <h2 id="rollback-title" className="af-panel-title">
          Roll back {env?.name ?? "this environment"} to {previous?.version}?
        </h2>
        <div className="dialog-content">
          <p>
            {env?.protected
              ? "This is a protected environment: in the product the rollback waits for an approver."
              : "The earlier version replaces the current one."}{" "}
            In this preview nothing is deployed; a simulated record is added.
          </p>
          <TextAreaField
            id="rollback-reason"
            label="Reason"
            rows={3}
            value={reason}
            error={error}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError(undefined);
            }}
          />
        </div>
      </Dialog>
    </div>
  );
}

/* Logs -------------------------------------------------------------------------------------- */

const LEVELS: readonly { value: "all" | LogLine["level"]; label: string }[] = [
  { value: "all", label: "All levels" },
  { value: "error", label: "Errors" },
  { value: "warn", label: "Warnings" },
  { value: "info", label: "Info" },
  { value: "debug", label: "Debug" },
];

export function Logs({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const router = useRouter();
  const search = useSearchParams();
  const envs = ctx.scoped.environments;
  const env =
    envs.find((e) => e.id === search.get("env")) ??
    envs.find((e) => ctx.scoped.logs.some((l) => l.environmentId === e.id)) ??
    envs[0];
  const [level, setLevel] = useState<"all" | LogLine["level"]>("all");
  const [service, setService] = useState("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(20);
  const lines = ctx.scoped.logs.filter((l) => l.environmentId === env?.id);
  const services = Array.from(new Set(lines.map((l) => l.service)));
  const rows = lines.filter(
    (l) =>
      (level === "all" || l.level === level) &&
      (service === "all" || l.service === service) &&
      (!query || l.message.toLowerCase().includes(query.toLowerCase())),
  );
  return (
    <div className="stack">
      <PageHeader
        title="Logs"
        lede="Recent log lines per environment. Sensitive values are redacted before storage."
        entry={entryById(entryId)}
      />
      {!env ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<ScrollText size={22} />} title="No environments">
              Logs appear once an environment exists and sends them.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <FilterSelect
                label="Environment"
                value={env.id}
                onChange={(v) => router.replace(ctx.href(`logs?env=${v}`), { scroll: false })}
                options={envs.map((e) => ({ value: e.id, label: e.name }))}
              />
              <FilterSelect label="Level" value={level} onChange={setLevel} options={LEVELS} />
              <FilterSelect
                label="Service"
                value={service}
                onChange={setService}
                options={[
                  { value: "all", label: "All services" },
                  ...services.map((s) => ({ value: s, label: s })),
                ]}
              />
              <SearchBox
                label="Search messages"
                value={query}
                onChange={setQuery}
                placeholder="Text in the message"
              />
            </Toolbar>
            <ResultCount shown={Math.min(shown, rows.length)} total={lines.length} noun="lines" />
            <p className="text-xs muted" style={{ margin: 0 }}>
              Sample lines, newest first. Live tailing is not available yet, so this view does not
              update by itself.
            </p>
          </PanelBody>
          {lines.length === 0 ? (
            <PanelBody>
              <p className="muted">This environment has sent no logs in the retained window.</p>
            </PanelBody>
          ) : rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setLevel("all");
                  setService("all");
                  setQuery("");
                }}
              />
            </PanelBody>
          ) : (
            <div
              className="log-view"
              role="region"
              aria-label={`Log lines for ${env.name}`}
              tabIndex={0}
            >
              <table className="log-table">
                <caption className="af-sr-only">Log lines for {env.name}</caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Level</th>
                    <th scope="col">Service</th>
                    <th scope="col">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, shown).map((l) => (
                    <tr key={l.id} data-level={l.level}>
                      <td className="af-mono">
                        <time dateTime={l.at}>{l.at.slice(11, 19)}</time>
                      </td>
                      <td>
                        <span className="log-level" data-level={l.level}>
                          {l.level}
                        </span>
                      </td>
                      <td className="af-mono">{l.service}</td>
                      <td className="af-mono log-message">{l.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > shown ? (
            <div className="panel-foot">
              <Button size="sm" variant="secondary" onClick={() => setShown(shown + 20)}>
                Load older lines
              </Button>
            </div>
          ) : null}
        </Panel>
      )}
    </div>
  );
}

/* Monitoring -------------------------------------------------------------------------------- */

function Sparkline({ values, label }: { values: readonly number[]; label: string }) {
  const w = 240;
  const h = 56;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const pts = values
    .map(
      (v, i) =>
        `${((i / Math.max(values.length - 1, 1)) * w).toFixed(1)},${(h - 4 - ((v - min) / span) * (h - 8)).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="sparkline"
      role="img"
      aria-label={label}
      preserveAspectRatio="none"
    >
      <polyline
        points={pts}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function MetricCard({ panel, range }: { panel: MetricPanel; range: TimeRange }) {
  const ctx = useOrgContext();
  const values = panel.series[range];
  const last = values.at(-1);
  const fmt = (n: number) => `${n.toLocaleString("en")} ${panel.unit}`;
  return (
    <Panel className="metric-card" data-state={panel.state}>
      <PanelHeader
        title={panel.title}
        description={panel.unit}
        headingLevel={2}
        actions={
          panel.state === "ok" ? undefined : (
            <Status
              value={panel.state}
              label={
                panel.state === "zero"
                  ? "Measured zero"
                  : panel.state === "stale"
                    ? "Stale"
                    : "Unavailable"
              }
            />
          )
        }
      />
      <PanelBody>
        {panel.state === "unavailable" ? (
          <div className="metric-empty">
            <p className="metric-value subtle">No value</p>
            <p className="text-sm muted">{panel.reason}</p>
          </div>
        ) : (
          <>
            <p className="metric-value">{last !== undefined ? fmt(last) : "No value"}</p>
            <Sparkline
              values={values}
              label={`${panel.title} over ${range}: from ${fmt(values[0] ?? 0)} to ${fmt(last ?? 0)}, peak ${fmt(Math.max(...values))}`}
            />
            <p className="text-xs muted" style={{ margin: "0.5rem 0 0" }}>
              {panel.state === "stale" && panel.staleSince ? (
                <>
                  Last sample <Time iso={panel.staleSince} now={ctx.data.now} />. {panel.reason}
                </>
              ) : panel.state === "zero" ? (
                panel.reason
              ) : (
                `Peak ${fmt(Math.max(...values))} · low ${fmt(Math.min(...values))}`
              )}
            </p>
          </>
        )}
      </PanelBody>
    </Panel>
  );
}

export function Monitoring({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const router = useRouter();
  const search = useSearchParams();
  const envs = ctx.scoped.environments;
  const env =
    envs.find((e) => e.id === search.get("env")) ??
    envs.find((e) => ctx.scoped.metrics.some((m) => m.environmentId === e.id)) ??
    envs[0];
  const range = (["1h", "24h", "7d"] as const).find((r) => r === search.get("range")) ?? "24h";
  const panels = ctx.scoped.metrics.filter((m) => m.environmentId === env?.id);
  const go = (envId: string, r: TimeRange) =>
    router.replace(ctx.href(`monitoring?env=${envId}${r === "24h" ? "" : `&range=${r}`}`), {
      scroll: false,
    });
  return (
    <div className="stack">
      <PageHeader
        title="Monitoring"
        lede="Health metrics per environment. A missing metric is shown as unavailable, never as zero."
        entry={entryById(entryId)}
      />
      {!env ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<Activity size={22} />} title="No environments">
              Metrics appear once an environment reports them.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <>
          <div className="toolbar">
            <FilterSelect
              label="Environment"
              value={env.id}
              onChange={(v) => go(v, range)}
              options={envs.map((e) => ({ value: e.id, label: e.name }))}
            />
            <div className="af-field">
              <span className="af-label">Range</span>
              <SegmentedControl
                name="range"
                legend="Time range"
                value={range}
                onChange={(r) => go(env.id, r)}
                options={[
                  { value: "1h", label: "1 hour" },
                  { value: "24h", label: "24 hours" },
                  { value: "7d", label: "7 days" },
                ]}
              />
            </div>
          </div>
          <div className="meta-line">
            <Status value={env.status} />
            <span>{env.name}</span>
            <Sim>Sample series, not measurements</Sim>
          </div>
          {panels.length === 0 ? (
            <Panel>
              <PanelBody>
                <EmptyState
                  icon={<Activity size={22} />}
                  title="Monitoring unavailable for this environment"
                >
                  No collector reports metrics for {env.name}. Nothing is measured, so nothing is
                  shown. Metrics appear once a collector is connected.
                </EmptyState>
              </PanelBody>
            </Panel>
          ) : (
            <div className="metric-grid">
              {panels.map((p) => (
                <MetricCard key={p.id} panel={p} range={range} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
