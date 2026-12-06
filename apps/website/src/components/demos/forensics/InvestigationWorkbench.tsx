"use client";

import { Briefcase, FileCheck2, Star } from "lucide-react";
import { useId, Fragment, useState } from "react";
import {
  caseGap,
  caseInfo,
  histogram,
  hypotheses,
  records,
  sources,
  type Link,
  type SourceId,
} from "@/content/forensics-demo";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { cn } from "@/lib/cn";
import { SimulatedBadge } from "./SimulatedBadge";
import { ScrollRegion } from "@/components/ui/ScrollRegion";

const linkStyle: Record<Link, string> = {
  observed: "text-info",
  corroborated: "text-success",
  inferred: "text-warning",
  unknown: "text-subtle",
};

const sourceIds = Object.keys(sources) as SourceId[];
const maxBucket = Math.max(
  ...histogram.map((b) => Object.values(b).reduce((a, v) => a + (v ?? 0), 0)),
);

/**
 * A synthetic case in the planned investigation workbench: filter by source, star records,
 * select one to see its integrity fields and links. Local state only.
 */
export function InvestigationWorkbench() {
  const labelId = useId();
  const [enabled, setEnabled] = useState<Record<SourceId, boolean>>({
    agent: true,
    sensor: true,
    git: true,
    ci: true,
    cloud: true,
  });
  const [starred, setStarred] = useState<Set<string>>(() => new Set(["ev_7a05"]));
  const [selectedId, setSelectedId] = useState("ev_7a05");

  const visible = records.filter((r) => enabled[r.source]);
  const selected = records.find((r) => r.id === selectedId) ?? records[4]!;

  const toggleStar = (id: string) =>
    setStarred((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div
      {...previewRegionProps("ForgeForensics investigation workbench", labelId)}
      className="@container"
    >
      {/* Case header */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
        <Briefcase aria-hidden="true" className="size-4 text-accent" strokeWidth={1.7} />
        <p className="min-w-0 text-[13px] text-fg">
          <span className="font-mono text-muted">{caseInfo.id}</span> {caseInfo.title}
        </p>
        <PreviewLabel kind="concept-preview" className="ml-auto" id={labelId} />
        <SimulatedBadge text="Synthetic case" />
      </div>

      <div className="grid @4xl:grid-cols-[190px_minmax(0,1fr)_280px]">
        {/* Sources */}
        <div className="border-b border-line p-4 @4xl:border-r @4xl:border-b-0">
          <p className="text-[12px] text-subtle">Sources</p>
          <ul className="mt-2 flex flex-wrap gap-1.5 @4xl:flex-col @4xl:gap-1">
            {sourceIds.map((id) => {
              const count = records.filter((r) => r.source === id).length;
              return (
                <li key={id}>
                  <button
                    type="button"
                    aria-pressed={enabled[id]}
                    onClick={() => setEnabled((e) => ({ ...e, [id]: !e[id] }))}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[12.5px] transition-colors",
                      enabled[id]
                        ? "border-line-strong bg-surface-2 text-fg"
                        : "border-line text-subtle line-through decoration-subtle/60",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: sources[id].color, opacity: enabled[id] ? 1 : 0.35 }}
                    />
                    <span className="flex-1">{sources[id].label}</span>
                    <span className="font-mono text-[11px] text-subtle">{count}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <dl className="mt-5 hidden space-y-2 text-[12px] @4xl:block">
            <div>
              <dt className="text-subtle">Window</dt>
              <dd className="mt-0.5 font-mono text-[11px] text-muted">{caseInfo.window}</dd>
            </div>
            <div>
              <dt className="text-subtle">Integrity</dt>
              <dd className="mt-0.5 font-mono text-[11px] text-success">
                {records.length}/{records.length} signatures valid
              </dd>
            </div>
            <div>
              <dt className="text-subtle">Coverage</dt>
              <dd className="mt-0.5 font-mono text-[11px] text-warning">1 heartbeat gap</dd>
            </div>
          </dl>
        </div>

        {/* Timeline */}
        <div className="min-w-0 border-b border-line @4xl:border-b-0">
          <div aria-hidden="true" className="border-b border-line px-4 pt-4 pb-2 sm:px-5">
            <div className="flex h-16 items-end gap-[3px]">
              {histogram.map((b, i) => {
                const total = sourceIds.reduce((a, s) => a + (enabled[s] ? (b[s] ?? 0) : 0), 0);
                const gap = Object.keys(b).length === 0;
                return (
                  <div key={i} className="flex h-full flex-1 flex-col justify-end">
                    {gap ? (
                      <div className="h-full rounded-sm border border-dashed border-warning/50 bg-[repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--af-color-warning)_18%,transparent)_4px_6px)]" />
                    ) : (
                      <div
                        className="flex flex-col-reverse overflow-hidden rounded-sm"
                        style={{ height: `${(total / maxBucket) * 100}%` }}
                      >
                        {sourceIds.map((s) =>
                          enabled[s] && b[s] ? (
                            <span
                              key={s}
                              style={{ flexGrow: b[s], background: sources[s].color }}
                              className="block min-h-px opacity-85"
                            />
                          ) : null,
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-subtle">
              <span>14:02</span>
              <span className="text-warning">gap</span>
              <span>14:16 UTC</span>
            </div>
          </div>

          <ScrollRegion label="Synthetic case records">
            <table className="w-full min-w-[560px] text-left text-[12.5px]">
              <caption className="sr-only">Synthetic case records in time order (UTC)</caption>
              <thead className="text-[11px] text-subtle">
                <tr className="border-b border-line">
                  <th className="w-8 py-2 pl-3 font-normal">
                    <span className="sr-only">Starred</span>
                  </th>
                  <th className="py-2 font-normal">Time (UTC)</th>
                  <th className="py-2 font-normal">Event</th>
                  <th className="py-2 pr-4 text-right font-normal">Link</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const isSel = r.id === selected.id;
                  return (
                    <Fragment key={r.id}>
                      <tr
                        className={cn(
                          "border-b border-line transition-colors",
                          isSel ? "bg-accent-soft/60" : "hover:bg-surface-2/50",
                        )}
                      >
                        <td className="py-1.5 pl-3 align-top">
                          <button
                            type="button"
                            aria-pressed={starred.has(r.id)}
                            aria-label={`Star ${r.id}`}
                            onClick={() => toggleStar(r.id)}
                            className="grid size-6 place-items-center rounded text-subtle hover:text-fg"
                          >
                            <Star
                              aria-hidden="true"
                              className={cn(
                                "size-3.5",
                                starred.has(r.id) && "fill-warning text-warning",
                              )}
                            />
                          </button>
                        </td>
                        <td className="py-1.5 align-top font-mono text-[11.5px] whitespace-nowrap text-muted">
                          <span
                            aria-hidden="true"
                            className="mr-2 inline-block h-3 w-[3px] translate-y-[2px] rounded-full"
                            style={{ background: sources[r.source].color }}
                          />
                          {r.time}
                        </td>
                        <td className="py-1.5 align-top">
                          <button
                            type="button"
                            aria-pressed={isSel}
                            onClick={() => setSelectedId(r.id)}
                            className="text-left text-fg hover:underline"
                          >
                            {r.event}
                          </button>
                          <span className="mt-0.5 flex flex-wrap gap-1">
                            <span className="font-mono text-[10.5px] text-subtle">
                              {sources[r.source].label}
                            </span>
                            {r.tags.map((tag) => (
                              <span
                                key={tag}
                                className={cn(
                                  "rounded px-1.5 font-mono text-[10px]",
                                  tag === "suspicious"
                                    ? "bg-danger-soft text-danger"
                                    : tag === "agent claim"
                                      ? "bg-warning-soft text-warning"
                                      : "bg-surface-3 text-muted",
                                )}
                              >
                                {tag}
                              </span>
                            ))}
                          </span>
                        </td>
                        <td
                          className={cn(
                            "py-1.5 pr-4 text-right align-top font-mono text-[11px]",
                            linkStyle[r.link],
                          )}
                        >
                          {r.link}
                        </td>
                      </tr>
                      {r.id === caseGap.after ? (
                        <tr className="border-b border-line bg-warning-soft/50">
                          <td />
                          <td
                            colSpan={3}
                            className="py-1.5 pr-4 font-mono text-[11px] text-warning"
                          >
                            ⋯ {caseGap.text}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-subtle">
                      All sources are filtered out.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </ScrollRegion>
        </div>

        {/* Detail */}
        <div aria-live="polite" className="p-4 @4xl:border-l @4xl:border-line">
          <p className="text-[12px] text-subtle">Record</p>
          <p className="mt-1 text-[13.5px] leading-snug text-fg">{selected.event}</p>
          <dl className="mt-3 grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 font-mono text-[11px]">
            <dt className="text-subtle">evidence_id</dt>
            <dd className="truncate text-fg">{selected.id}</dd>
            <dt className="text-subtle">source</dt>
            <dd className="truncate text-fg">{sources[selected.source].label}</dd>
            <dt className="text-subtle">actor</dt>
            <dd className="truncate text-fg">{selected.actor}</dd>
            <dt className="text-subtle">sequence</dt>
            <dd className="text-fg">{selected.seq}</dd>
            <dt className="text-subtle">content hash</dt>
            <dd className="truncate text-fg">{selected.hash}</dd>
            <dt className="text-subtle">signature</dt>
            <dd className="text-success">valid · key col-k3</dd>
            <dt className="text-subtle">link</dt>
            <dd className={linkStyle[selected.link]}>{selected.link}</dd>
            <dt className="text-subtle">supported by</dt>
            <dd className="truncate text-fg">{selected.supports?.join(", ") ?? "none"}</dd>
          </dl>
          <div className="mt-4 space-y-2">
            {hypotheses.map((h) => (
              <div
                key={h.id}
                className="rounded-lg border border-line bg-surface-1/70 p-2.5 text-[12px] leading-snug"
              >
                <p className="text-fg">
                  <span className="font-mono text-accent">{h.id}</span> {h.text}
                </p>
                <p className="mt-1 text-subtle">
                  {h.support} Confidence: {h.confidence}.
                </p>
              </div>
            ))}
          </div>
          <p className="mt-3 flex items-start gap-2 text-[11.5px] leading-snug text-subtle">
            <FileCheck2 aria-hidden="true" className="mt-px size-3.5 shrink-0" />
            Report export carries a signed manifest and custody entry, and needs case-scope
            approval.
          </p>
        </div>
      </div>
    </div>
  );
}
