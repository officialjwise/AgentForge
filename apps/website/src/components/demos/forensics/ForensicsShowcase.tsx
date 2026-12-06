"use client";

import { Fingerprint, GitFork, Radar } from "lucide-react";
import { EvidenceTimeline } from "@/components/demos/EvidenceTimeline";
import { useTabs } from "@/hooks/useTabs";
import { cn } from "@/lib/cn";
import { InvestigationWorkbench } from "./InvestigationWorkbench";
import { SensorConsole } from "./SensorConsole";

const TABS = [
  { label: "Runtime sensor", sub: "ForgeSensor", icon: Radar },
  { label: "Investigation", sub: "ForgeForensics", icon: Fingerprint },
  { label: "Provenance", sub: "Evidence links", icon: GitFork },
] as const;

/** Three views of the planned forensic plane. All data is synthetic and labeled. */
export function ForensicsShowcase({ initial = 0 }: { initial?: number }) {
  const { active, tabProps, panelProps } = useTabs(TABS.length, initial);
  return (
    <div>
      <div
        role="tablist"
        aria-label="Forensic readiness views"
        className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-surface-1 p-1 sm:inline-grid"
      >
        {TABS.map((tab, i) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.label}
              {...tabProps(i)}
              className={cn(
                "flex items-center justify-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors sm:px-4",
                i === active ? "bg-surface-3 text-fg shadow-sm" : "text-muted hover:text-fg",
              )}
            >
              <Icon
                aria-hidden="true"
                className="hidden size-4 shrink-0 sm:block"
                strokeWidth={1.7}
              />
              <span>
                <span className="block text-[13px] leading-tight">{tab.label}</span>
                <span className="block font-mono text-[10.5px] leading-tight text-muted">
                  {tab.sub}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div {...panelProps} className="mt-5 rounded-2xl">
        <div key={active} className="animate-fade-up">
          {active === 0 ? (
            <div className="window overflow-hidden">
              <SensorConsole />
            </div>
          ) : null}
          {active === 1 ? (
            <div className="window overflow-hidden">
              <InvestigationWorkbench />
            </div>
          ) : null}
          {active === 2 ? <EvidenceTimeline /> : null}
        </div>
      </div>
    </div>
  );
}
