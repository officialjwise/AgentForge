"use client";

import {
  Box,
  Cpu,
  GitCommitHorizontal,
  MessageSquareText,
  Rocket,
  SquareTerminal,
  TriangleAlert,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { cn } from "@/lib/cn";

type Link = "observed" | "corroborated" | "inferred" | "unknown";

interface EvidenceNode {
  id: string;
  time: string;
  layer: string;
  title: string;
  icon: LucideIcon;
  source: string;
  hash: string;
  link: Link;
  linkedBy: string;
  note: string;
}

const NODES: EvidenceNode[] = [
  {
    id: "task",
    time: "14:02:11.204Z",
    layer: "Control plane",
    title: "Task created by a product owner",
    icon: UserRound,
    source: "identity + task service",
    hash: "sha256:0b7e…41d2",
    link: "observed",
    linkedBy: "authenticated session and task ID",
    note: "Principal derived from the authenticated identity, not from the event payload.",
  },
  {
    id: "model",
    time: "14:02:13.880Z",
    layer: "Model gateway",
    title: "Model invocation proposes a patch",
    icon: MessageSquareText,
    source: "model gateway record",
    hash: "sha256:9a2c…7e10",
    link: "observed",
    linkedBy: "run, step and trace IDs",
    note: "Records model, provider, token usage and output hash. Private model reasoning is not captured.",
  },
  {
    id: "tool",
    time: "14:02:19.512Z",
    layer: "Runtime",
    title: "Tool call runs the test suite",
    icon: SquareTerminal,
    source: "ForgeTerminal + policy decision",
    hash: "sha256:51f0…c3aa",
    link: "observed",
    linkedBy: "policy decision and tool invocation IDs",
    note: "Real exit code, duration and bounded output references. Output is redacted before storage.",
  },
  {
    id: "exec",
    time: "14:02:19.530Z",
    layer: "Runtime sensor",
    title: "Process exec observed by ForgeSensor",
    icon: Cpu,
    source: "ForgeSensor collector col-a1",
    hash: "sha256:e44d…0f98",
    link: "corroborated",
    linkedBy: "workspace identity and process start time",
    note: "Independently collected. Corroborates that the tool call ran in the expected workspace.",
  },
  {
    id: "commit",
    time: "14:03:02.090Z",
    layer: "Git provider",
    title: "Commit 3f9d2c1 pushed to task branch",
    icon: GitCommitHorizontal,
    source: "provider webhook, signature verified",
    hash: "git:3f9d2c1",
    link: "observed",
    linkedBy: "commit hash and provider delivery ID",
    note: "The provider's own record, verified on receipt, is linked to the run that produced the change.",
  },
  {
    id: "build",
    time: "14:07:45.311Z",
    layer: "CI",
    title: "Signed build artifact",
    icon: Box,
    source: "CI attestation",
    hash: "sha256:4be1…c09a",
    link: "corroborated",
    linkedBy: "provenance attestation over the commit",
    note: "Build provenance binds the artifact digest to the reviewed commit.",
  },
  {
    id: "deploy",
    time: "14:21:09.004Z",
    layer: "Cloud audit",
    title: "Staging deployment of the same digest",
    icon: Rocket,
    source: "cloud audit trail",
    hash: "sha256:4be1…c09a",
    link: "inferred",
    linkedBy: "artifact digest and time window",
    note: "The audit event names the digest but not the run. The link is inferred and labeled that way.",
  },
];

const linkStyle: Record<Link, string> = {
  observed: "border-info/40 bg-info-soft text-info",
  corroborated: "border-success/40 bg-success-soft text-success",
  inferred: "border-warning/40 bg-warning-soft text-warning",
  unknown: "border-line-strong bg-surface-2 text-muted",
};

export function EvidenceTimeline() {
  const labelId = useId();
  const [selected, setSelected] = useState("exec");
  const node = NODES.find((n) => n.id === selected) ?? NODES[0]!;

  return (
    <div {...previewRegionProps("Evidence timeline", labelId)} className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <PreviewLabel kind="illustrative-demo" id={labelId} />
        <div className="flex flex-wrap gap-1.5" aria-label="Link status legend">
          {(["observed", "corroborated", "inferred", "unknown"] as const).map((l) => (
            <span
              key={l}
              className={cn(
                "rounded-md border px-1.5 py-0.5 font-mono text-[10.5px]",
                linkStyle[l],
              )}
            >
              {l}
            </span>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <ol
          className="relative border-b border-line p-4 sm:p-6 lg:border-r lg:border-b-0"
          aria-label="Evidence timeline for synthetic case CASE-0192"
        >
          <span
            aria-hidden="true"
            className="absolute top-8 bottom-8 left-[39px] w-px bg-line-strong sm:left-[47px]"
          />
          {NODES.map((n, i) => {
            const Icon = n.icon;
            const active = n.id === selected;
            return (
              <li key={n.id} className="relative">
                {i === 4 ? (
                  <div className="relative my-1.5 ml-11 flex items-start gap-2 rounded-lg border border-dashed border-warning/50 px-3 py-2 text-[12px] text-warning">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      Sequence gap 1412 to 1415 from collector col-a1. Possible omission; it cannot
                      prove what was lost.
                    </span>
                  </div>
                ) : null}
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelected(n.id)}
                  className={cn(
                    "group relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors",
                    active ? "bg-surface-2" : "hover:bg-surface-2/60",
                  )}
                >
                  <span
                    className={cn(
                      "relative z-10 grid size-8 shrink-0 place-items-center rounded-lg border bg-surface-1 transition-colors",
                      active
                        ? "border-accent text-accent"
                        : "border-line-strong text-muted group-hover:text-fg",
                    )}
                  >
                    <Icon aria-hidden="true" className="size-4" strokeWidth={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] text-fg">{n.title}</span>
                    <span className="block font-mono text-[11px] text-subtle">
                      {n.time} · {n.layer}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "hidden shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] sm:inline",
                      linkStyle[n.link],
                    )}
                  >
                    {n.link}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="bg-bg-raised/60 p-5 sm:p-7" aria-live="polite">
          <div key={node.id} className="animate-fade-up">
            <p className="text-eyebrow">Evidence record</p>
            <h3 className="mt-3 text-xl text-fg">{node.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{node.note}</p>
            <dl className="mt-6 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface-1 text-[12.5px]">
              {[
                ["Source", node.source],
                ["Content hash", node.hash],
                ["Linked by", node.linkedBy],
                ["Link status", node.link],
                ["Case", "CASE-0192 (synthetic)"],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-[110px_1fr] gap-3 px-4 py-2.5">
                  <dt className="text-subtle">{k}</dt>
                  <dd className="min-w-0 font-mono text-[12px] break-words text-fg/90">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-[12.5px] leading-relaxed text-subtle">
              Time proximity alone is never treated as attribution. Clock uncertainty and missing
              sources are shown, not hidden.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
