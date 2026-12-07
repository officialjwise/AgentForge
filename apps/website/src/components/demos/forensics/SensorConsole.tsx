"use client";

import { Activity, Cpu, Gauge, Radar, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import {
  buffers,
  collectionPoints,
  destinations,
  procTree,
  stream,
  workspace,
  type Verdict,
} from "@/content/forensics-demo";
import { useStoryClock } from "@/hooks/useStoryClock";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { cn } from "@/lib/cn";
import { SimulatedBadge } from "./SimulatedBadge";
import { ScrollRegion } from "@/components/ui/ScrollRegion";

const EVENT_MS = 900;
const VISIBLE = 7;
/** Every pass through the stream loses one event here, to show how gaps are reported. */
const GAP_AT = 9;
const DEST_ROWS = [0, 2, 4];
const ROW_H = 40;

const verdictText: Record<Verdict, string> = {
  allowed: "text-success",
  denied: "text-danger",
  observed: "text-subtle",
};
const verdictStroke: Record<Verdict, string> = {
  allowed: "var(--af-color-success)",
  denied: "var(--af-color-danger)",
  observed: "var(--af-color-border-strong)",
};

/** Deterministic pseudo-random value in 0..1 for a sparkline. */
function wave(i: number) {
  // Rounded so server and client render identical attribute strings.
  return Math.round((0.5 + 0.3 * Math.sin(i * 0.9) + 0.18 * Math.sin(i * 2.3 + 1)) * 1000) / 1000;
}

export function SensorConsole() {
  const labelId = useId();
  // A long loop: the stream keeps moving while visible; reduced motion holds one moment.
  const { ref, inView, t, mode, motionState, toggle } = useStoryClock({
    end: EVENT_MS * stream.length * 40,
    tick: 150,
    loop: true,
    staticAt: EVENT_MS * 16,
  });
  const [selected, setSelected] = useState<number>(4182);

  const n = Math.floor(t / EVENT_MS);
  const cycle = stream.length;
  const rows: Array<
    | { kind: "event"; seq: number; at: number; e: (typeof stream)[number] }
    | { kind: "gap"; seq: number }
  > = [];
  for (let k = Math.max(0, n - VISIBLE + 1); k <= n; k++) {
    const lost = Math.floor((k + cycle - GAP_AT) / cycle); // events lost so far
    const seq = 4400 + k + lost;
    if (k % cycle === GAP_AT) rows.push({ kind: "gap", seq: seq - 1 });
    rows.push({ kind: "event", seq, at: 52_418 + k * 137, e: stream[k % cycle]! });
  }
  const shownRows = rows.slice(-VISIBLE);
  const drops = Math.max(0, Math.floor((n + cycle - GAP_AT) / cycle));
  const spark = Array.from({ length: 28 }, (_, i) => wave(i + n));
  const rate = Math.round(180 + 90 * wave(n));
  const proc = procTree.find((p) => p.pid === selected) ?? procTree[3]!;
  const procDest = proc.dest !== undefined ? destinations[proc.dest] : undefined;

  return (
    <div
      ref={ref}
      {...previewRegionProps("ForgeSensor console", labelId)}
      data-offscreen={inView ? undefined : ""}
      className="@container"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
        <Radar aria-hidden="true" className="size-4 text-accent" strokeWidth={1.7} />
        <p className="font-mono text-[12px] text-muted">
          ForgeSensor{" "}
          <span className="text-subtle">
            · node {workspace.node} · scope: {workspace.scope}
          </span>
        </p>
        <PreviewLabel kind="concept-preview" className="ml-auto" id={labelId} />
        <SimulatedBadge text="Simulated telemetry" />
        {mode === "motion" ? (
          <MotionToggle state={motionState} subject="sensor event stream" onToggle={toggle} />
        ) : null}
      </div>

      {/* KPIs */}
      <dl className="grid grid-cols-2 border-b border-line @xl:grid-cols-3 @4xl:grid-cols-5">
        <div className="border-r border-b border-line p-4 @4xl:border-b-0">
          <dt className="flex items-center gap-1.5 text-[12px] text-subtle">
            <Activity aria-hidden="true" className="size-3.5" /> Events per second
          </dt>
          <dd className="mt-1 flex items-end justify-between gap-3">
            <span className="font-mono text-xl text-fg tabular-nums">{rate}</span>
            <svg aria-hidden="true" viewBox="0 0 56 18" className="h-5 w-20 text-accent">
              <polyline
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                points={spark.map((v, i) => `${i * 2},${(18 - v * 16).toFixed(2)}`).join(" ")}
              />
            </svg>
          </dd>
        </div>
        <div className="border-b border-line p-4 @xl:border-r @4xl:border-b-0">
          <dt className="flex items-center gap-1.5 text-[12px] text-subtle">
            <Gauge aria-hidden="true" className="size-3.5" /> Event buffer used
          </dt>
          <dd className="mt-1">
            <span className="font-mono text-xl text-fg tabular-nums">
              {Math.round(buffers[0]!.base * 100 + 10 * wave(n))}%
            </span>
            <span className="mt-2 block h-1 overflow-hidden rounded-full bg-surface-3">
              <span
                className="block h-full origin-left rounded-full bg-info transition-transform duration-500"
                style={{ transform: `scaleX(${(buffers[0]!.base + 0.1 * wave(n)).toFixed(3)})` }}
              />
            </span>
          </dd>
        </div>
        <div className="border-r border-b border-line p-4 @xl:border-r-0 @4xl:border-r @4xl:border-b-0">
          <dt className="flex items-center gap-1.5 text-[12px] text-subtle">
            <TriangleAlert aria-hidden="true" className="size-3.5" /> Dropped events
          </dt>
          <dd
            className={cn(
              "mt-1 font-mono text-xl tabular-nums",
              drops ? "text-warning" : "text-fg",
            )}
          >
            {drops}
          </dd>
        </div>
        <div className="border-b border-line p-4 @xl:border-r @xl:border-b-0 @4xl:border-b-0">
          <dt className="text-[12px] text-subtle">Sequence gaps</dt>
          <dd
            className={cn(
              "mt-1 font-mono text-xl tabular-nums",
              drops ? "text-warning" : "text-fg",
            )}
          >
            {drops}
          </dd>
        </div>
        <div className="col-span-2 p-4 @xl:col-span-1 @4xl:col-span-1">
          <dt className="flex items-center gap-1.5 text-[12px] text-subtle">
            <Cpu aria-hidden="true" className="size-3.5" /> Collection points
          </dt>
          <dd className="mt-1 font-mono text-xl text-fg tabular-nums">
            {collectionPoints.filter((c) => c.status === "attached").length}
            <span className="text-subtle"> / {collectionPoints.length}</span>
          </dd>
        </div>
      </dl>

      {/* Process ancestry and collection health */}
      <div className="grid border-b border-line @4xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 p-4 sm:p-5">
          <p className="text-[12px] text-subtle">
            Process ancestry in workspace{" "}
            <span className="font-mono text-muted">{workspace.id}</span>
          </p>
          <div className="mt-3 grid grid-cols-[minmax(0,auto)_minmax(32px,1fr)_minmax(0,auto)]">
            <ul aria-label="Processes" className="min-w-0">
              {procTree.map((p) => {
                const isSel = p.pid === selected;
                return (
                  <li key={p.pid} style={{ height: ROW_H }} className="relative flex items-center">
                    <span
                      aria-hidden="true"
                      className="absolute top-0 bottom-0 border-l border-line"
                      style={{ left: `${p.depth * 14 - 8}px`, display: p.depth ? "block" : "none" }}
                    />
                    <button
                      type="button"
                      aria-pressed={isSel}
                      onClick={() => setSelected(p.pid)}
                      className={cn(
                        "relative flex min-w-0 items-center gap-2 rounded-md border px-2 py-1 text-left font-mono text-[12px] transition-colors",
                        isSel
                          ? "border-accent bg-accent-soft text-fg"
                          : "border-line bg-surface-1 text-muted hover:border-line-strong hover:text-fg",
                      )}
                      style={{ marginLeft: `${p.depth * 14}px` }}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          p.dest === 1
                            ? "bg-danger"
                            : p.dest !== undefined
                              ? "bg-success"
                              : "bg-subtle",
                        )}
                      />
                      <span className="truncate">
                        {p.binary}
                        <span className={isSel ? "text-muted" : "text-subtle"}> {p.pid}</span>
                      </span>
                    </button>
                    {p.dest !== undefined ? (
                      <span
                        aria-hidden="true"
                        className="ml-1 h-px min-w-3 flex-1"
                        style={{
                          background: verdictStroke[destinations[p.dest]!.verdict],
                          opacity: isSel ? 1 : 0.55,
                        }}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <svg
              aria-hidden="true"
              viewBox={`0 0 100 ${procTree.length * ROW_H}`}
              preserveAspectRatio="none"
              className="w-full"
              style={{ height: procTree.length * ROW_H }}
            >
              {procTree.map((p, i) => {
                if (p.dest === undefined) return null;
                const d = destinations[p.dest]!;
                const y1 = i * ROW_H + ROW_H / 2;
                const y2 = DEST_ROWS[p.dest]! * ROW_H + ROW_H / 2;
                const active = p.pid === selected;
                return (
                  <path
                    key={p.pid}
                    d={`M0 ${y1} C50 ${y1} 50 ${y2} 100 ${y2}`}
                    fill="none"
                    stroke={verdictStroke[d.verdict]}
                    strokeOpacity={active ? 1 : 0.55}
                    strokeWidth={active ? 2 : 1.25}
                    strokeDasharray={d.verdict === "denied" ? "4 4" : undefined}
                    vectorEffect="non-scaling-stroke"
                    className={
                      d.verdict === "denied"
                        ? "animate-[dash-flow_1.2s_linear_infinite]"
                        : undefined
                    }
                  />
                );
              })}
            </svg>
            <ul aria-label="Network destinations" className="min-w-0">
              {procTree.map((_, row) => {
                const di = DEST_ROWS.indexOf(row);
                const d = di >= 0 ? destinations[di] : undefined;
                return (
                  <li key={row} style={{ height: ROW_H }} className="flex items-center">
                    {d ? (
                      <span
                        className={cn(
                          "min-w-0 rounded-md border px-2 py-1 font-mono text-[11px]",
                          d.verdict === "denied"
                            ? "border-danger/50 bg-danger-soft text-fg"
                            : "border-line bg-surface-1 text-muted",
                        )}
                      >
                        <span className="block truncate">{d.addr}</span>
                        <span className={cn("block truncate text-[10px]", verdictText[d.verdict])}>
                          {d.label} · {d.verdict}
                        </span>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
          <div
            aria-live="polite"
            className="mt-3 rounded-lg border border-line bg-surface-1/70 px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed text-muted"
          >
            <span className="text-fg">
              {proc.binary} {proc.args}
            </span>{" "}
            · pid {proc.pid} · ppid {proc.ppid} · {workspace.run}
            {procDest ? (
              <>
                {" "}
                · connect {procDest.addr}{" "}
                <span className={verdictText[procDest.verdict]}>{procDest.verdict}</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="border-t border-line p-4 sm:p-5 @4xl:border-t-0 @4xl:border-l">
          <p className="text-[12px] text-subtle">Collection status</p>
          <ul className="mt-2 space-y-1.5 font-mono text-[11.5px]">
            {collectionPoints.map((c) => (
              <li key={c.name} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    c.status === "attached" ? "bg-success" : "bg-warning",
                  )}
                />
                <span className="w-14 shrink-0 text-subtle">{c.kind}</span>
                <span className="min-w-0 flex-1 truncate text-fg">{c.name}</span>
                <span className={c.status === "attached" ? "text-subtle" : "text-warning"}>
                  {c.status}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-5 text-[12px] text-subtle">Collector buffers</p>
          <ul className="mt-2 space-y-2.5 font-mono text-[11.5px]">
            {buffers.map((m, i) => {
              const v = Math.min(0.95, m.base + 0.06 * wave(n + i * 3));
              return (
                <li key={m.name}>
                  <span className="flex justify-between gap-2">
                    <span className="text-fg">
                      {m.name} <span className="text-subtle">{m.note}</span>
                    </span>
                    <span className="text-muted tabular-nums">{Math.round(v * 100)}%</span>
                  </span>
                  <span className="mt-1 block h-1 overflow-hidden rounded-full bg-surface-3">
                    <span
                      className="block h-full origin-left rounded-full bg-accent transition-transform duration-500"
                      style={{ transform: `scaleX(${v.toFixed(3)})` }}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-5 text-[11.5px] leading-relaxed text-subtle">
            Visibility limits are reported, never silently skipped. File-open activity cannot be
            collected on this simulated host.
          </p>
        </div>
      </div>

      {/* Event stream */}
      <ScrollRegion label="Simulated event stream">
        <table className="w-full min-w-[640px] text-left font-mono text-[11.5px]">
          <caption className="sr-only">Simulated event stream, newest last</caption>
          <thead className="text-subtle">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-normal sm:px-5">seq</th>
              <th className="py-2 font-normal">elapsed</th>
              <th className="py-2 font-normal">type</th>
              <th className="py-2 font-normal">pid</th>
              <th className="py-2 font-normal">process</th>
              <th className="py-2 font-normal">detail</th>
              <th className="px-4 py-2 text-right font-normal sm:px-5">verdict</th>
            </tr>
          </thead>
          <tbody>
            {shownRows.map((r) =>
              r.kind === "gap" ? (
                <tr key={`gap-${r.seq}`} className="border-b border-line bg-warning-soft/60">
                  <td colSpan={7} className="px-4 py-1.5 text-warning sm:px-5">
                    sequence gap at {r.seq}: 1 event lost (event buffer full) · reported, not hidden
                  </td>
                </tr>
              ) : (
                <tr
                  key={r.seq}
                  className={cn(
                    "border-b border-line transition-colors last:border-b-0",
                    r.e.pid === selected ? "bg-accent-soft/50" : "",
                  )}
                >
                  <td className="px-4 py-1.5 text-subtle tabular-nums sm:px-5">{r.seq}</td>
                  <td className="py-1.5 text-subtle tabular-nums">+{(r.at / 1000).toFixed(3)}s</td>
                  <td className="py-1.5 text-fg">{r.e.type}</td>
                  <td className="py-1.5 text-muted tabular-nums">{r.e.pid}</td>
                  <td className="py-1.5 text-fg">{r.e.binary}</td>
                  <td className="max-w-[220px] truncate py-1.5 text-muted">{r.e.detail}</td>
                  <td className={cn("px-4 py-1.5 text-right sm:px-5", verdictText[r.e.verdict])}>
                    {r.e.verdict}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </ScrollRegion>
    </div>
  );
}
