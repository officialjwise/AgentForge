"use client";

import { Cloud, Container, Laptop, Server, type LucideIcon } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { cn } from "@/lib/cn";

interface Backend {
  id: string;
  label: string;
  icon: LucideIcon;
  headline: string;
  rows: Array<[string, string, "good" | "neutral" | "caution"]>;
}

const BACKENDS: Backend[] = [
  {
    id: "local",
    label: "Local",
    icon: Laptop,
    headline: "Opt-in trusted execution on your own machine, with visibly different guarantees.",
    rows: [
      ["Isolation", "Your user account; explicit workspace authorization", "caution"],
      ["Network", "Your machine's network, policy-checked per tool", "neutral"],
      ["Credentials", "No implicit host-wide access", "good"],
      ["Runtime evidence", "Not available on macOS; tool records only", "caution"],
    ],
  },
  {
    id: "docker",
    label: "Docker",
    icon: Container,
    headline: "An isolated container per run, without the host Docker socket inside the agent.",
    rows: [
      ["Isolation", "Per-run container, non-root, read-only root where possible", "neutral"],
      ["Network", "Egress denied by default, approved destinations only", "good"],
      ["Credentials", "Brokered and short-lived; no ambient cloud keys", "good"],
      [
        "Runtime evidence",
        "ForgeSensor on a supported host, scoped to the run's workspace",
        "good",
      ],
    ],
  },
  {
    id: "vm",
    label: "Remote VM",
    icon: Server,
    headline: "A self-hosted machine you enroll, with mutual authentication and health reporting.",
    rows: [
      ["Isolation", "Dedicated VM; stronger than a shared container", "good"],
      ["Network", "Enrolled backend; remote URL not trusted until verified", "good"],
      ["Credentials", "Scoped per backend, never copied between backends", "good"],
      [
        "Runtime evidence",
        "ForgeSensor where the host supports the required collection points",
        "neutral",
      ],
    ],
  },
  {
    id: "cloud",
    label: "Managed cloud",
    icon: Cloud,
    headline: "Short-lived sandboxes on AWS first, with quotas, idle teardown and cost limits.",
    rows: [
      ["Isolation", "VM or hardened sandbox, validated before hostile code runs", "good"],
      ["Network", "Restricted egress and SSRF protection", "good"],
      ["Credentials", "Short-lived workload identity", "good"],
      ["Runtime evidence", "Sensor plus cloud audit sources, coverage reported", "good"],
    ],
  },
];

const toneDot = { good: "bg-success", neutral: "bg-info", caution: "bg-warning" } as const;

export function BackendSwitcher() {
  const labelId = useId();
  const [active, setActive] = useState(1);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const backend = BACKENDS[active]!;

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = BACKENDS.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = active === last ? 0 : active + 1;
    if (e.key === "ArrowLeft") next = active === 0 ? last : active - 1;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = last;
    if (next !== null) {
      e.preventDefault();
      setActive(next);
      tabs.current[next]?.focus();
    }
  };

  return (
    <div {...previewRegionProps("Execution backends", labelId)} className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <PreviewLabel kind="illustrative-demo" id={labelId} />
        <span className="font-mono text-[11px] text-subtle">
          project context is kept when switching
        </span>
      </div>
      <div className="p-4 sm:p-6">
        <div
          role="tablist"
          aria-label="Execution backend"
          className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-1 p-1 sm:grid-cols-4"
        >
          {BACKENDS.map((b, i) => {
            const Icon = b.icon;
            const selected = i === active;
            return (
              <button
                key={b.id}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                id={`${baseId}-tab-${b.id}`}
                role="tab"
                type="button"
                aria-selected={selected}
                aria-controls={`${baseId}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActive(i)}
                onKeyDown={onKeyDown}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-[13px] transition-colors",
                  selected ? "bg-surface-3 text-fg shadow-sm" : "text-muted hover:text-fg",
                )}
              >
                <Icon aria-hidden="true" className="size-4" strokeWidth={1.7} />
                {b.label}
              </button>
            );
          })}
        </div>

        <div
          id={`${baseId}-panel`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${backend.id}`}
          className="mt-5"
        >
          <div key={backend.id} className="animate-fade-up">
            <p className="text-[15px] leading-relaxed text-fg">{backend.headline}</p>
            <dl className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface-1">
              {backend.rows.map(([k, v, tone]) => (
                <div key={k} className="grid gap-1 px-4 py-3 sm:grid-cols-[150px_1fr] sm:gap-4">
                  <dt className="text-[13px] text-subtle">{k}</dt>
                  <dd className="flex items-start gap-2 text-[13px] text-fg/90">
                    <span
                      aria-hidden="true"
                      className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", toneDot[tone])}
                    />
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
