"use client";

import {
  ClipboardList,
  Code2,
  Eye,
  Fingerprint,
  FlaskConical,
  LockKeyhole,
  Network,
  PenTool,
  Rocket,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { AgentCore, agentStateLabel } from "@/components/agent/AgentCore";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { agentRoles, coordinator } from "@/content/agents";
import { useInView } from "@/hooks/useInView";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/cn";

const icons: Record<string, LucideIcon> = {
  analyst: ClipboardList,
  architect: Network,
  designer: PenTool,
  engineer: Code2,
  qa: FlaskConical,
  reviewer: Eye,
  security: ShieldCheck,
  devops: Rocket,
  forensic: Fingerprint,
};

const STEP_MS = 3400;
const RADIUS = 41; // percent of the square

function position(i: number) {
  const angle = (i / agentRoles.length) * Math.PI * 2 - Math.PI / 2;
  return {
    left: `${50 + RADIUS * Math.cos(angle)}%`,
    top: `${50 + RADIUS * Math.sin(angle)}%`,
    deg: (i / agentRoles.length) * 360,
  };
}

/**
 * Specialized agents around a coordinator. Selecting a role shows its responsibilities and its
 * authority boundary; the pointer arm shows which role currently holds the work.
 */
export function AgentOrbit() {
  const labelId = useId();
  const [active, setActive] = useState(3);
  const [playing, setPlaying] = useState(true);
  const reduced = useReducedMotion();
  const { ref, inView } = useInView<HTMLDivElement>();
  const detailId = useId();
  const armId = useId().replace(/:/g, "");
  const autoplay = !reduced && inView && playing;
  const role = agentRoles[active]!;
  const next = agentRoles[(active + 1) % agentRoles.length]!;

  useEffect(() => {
    if (!autoplay) return;
    const id = window.setTimeout(() => setActive((a) => (a + 1) % agentRoles.length), STEP_MS);
    return () => window.clearTimeout(id);
  }, [autoplay, active]);

  // Picking a role pauses the tour; the toggle stays available to resume it.
  const pick = (i: number) => {
    setActive(i);
    setPlaying(false);
  };

  return (
    <div
      ref={ref}
      {...previewRegionProps("Agent roles", labelId)}
      data-offscreen={inView ? undefined : ""}
      className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-14"
    >
      {/* Orbit */}
      <div className="relative mx-auto aspect-square w-full max-w-[540px]">
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          className="absolute inset-0 size-full overflow-visible"
        >
          <defs>
            <linearGradient
              id={armId}
              gradientUnits="userSpaceOnUse"
              x1="50"
              y1={50 - RADIUS + 5}
              x2="50"
              y2="38"
            >
              <stop offset="0" stopColor="var(--af-color-accent)" stopOpacity="0.9" />
              <stop offset="1" stopColor="var(--af-color-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <circle
            cx="50"
            cy="50"
            r={RADIUS + 7}
            fill="none"
            stroke="var(--af-color-border)"
            strokeWidth="0.25"
          />
          <g className="origin-center animate-[orbit-spin_80s_linear_infinite]">
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              fill="none"
              stroke="var(--af-color-border-strong)"
              strokeWidth="0.35"
              strokeDasharray="0.6 1.6"
            />
          </g>
          <circle
            cx="50"
            cy="50"
            r={RADIUS - 14}
            fill="none"
            stroke="var(--af-color-border)"
            strokeWidth="0.25"
          />
          {/* Pointer arm toward the active role */}
          <g
            className="origin-center transition-transform duration-700 ease-out-expo"
            style={{ transform: `rotate(${position(active).deg}deg)` }}
          >
            <line
              x1="50"
              y1={50 - RADIUS + 5}
              x2="50"
              y2="38"
              stroke={`url(#${armId})`}
              strokeWidth="0.6"
              strokeLinecap="round"
            />
            <circle cx="50" cy={50 - RADIUS} r="1.1" fill="var(--af-color-accent)" />
          </g>
        </svg>

        {/* Coordinator */}
        <div className="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
          <div className="pointer-events-none absolute top-[42%] left-1/2 size-[190px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/[0.12] blur-3xl" />
          <AgentCore
            state={role.state}
            size={150}
            float
            className="relative h-auto w-[28vw] max-w-[150px] sm:w-[150px]"
          />
          <p className="relative mt-1 text-[13px] font-medium text-fg">{coordinator.name}</p>
          <p className="relative font-mono text-[11px] text-muted">
            {agentStateLabel[role.state].toLowerCase()} · {role.short.toLowerCase()}
          </p>
        </div>

        {/* Roles */}
        <ul aria-label="Specialized agents">
          {agentRoles.map((r, i) => {
            const Icon = icons[r.id] ?? Code2;
            const pos = position(i);
            const selected = i === active;
            return (
              <li
                key={r.id}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left: pos.left, top: pos.top }}
              >
                <button
                  type="button"
                  aria-pressed={selected}
                  aria-controls={detailId}
                  onClick={() => pick(i)}
                  className="group flex flex-col items-center gap-1.5 rounded-xl p-1"
                >
                  <span
                    className={cn(
                      "grid size-10 place-items-center rounded-xl border bg-bg-raised transition-all duration-300 sm:size-12",
                      selected
                        ? "scale-110 border-accent text-accent shadow-[var(--af-glow-accent)]"
                        : "border-line-strong text-muted group-hover:border-accent-line group-hover:text-fg",
                    )}
                  >
                    <Icon
                      aria-hidden="true"
                      className="size-[18px] transition-transform duration-300 group-hover:scale-110 sm:size-5"
                      strokeWidth={1.6}
                    />
                  </span>
                  <span
                    className={cn(
                      "hidden text-[12px] whitespace-nowrap transition-colors sm:block",
                      selected ? "text-fg" : "text-subtle group-hover:text-muted",
                    )}
                  >
                    {r.short}
                  </span>
                  <span className="sr-only sm:hidden">{r.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Detail */}
      <div>
        <div className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
            <PreviewLabel kind="concept-preview" id={labelId} />
            {reduced ? null : (
              <MotionToggle
                state={playing ? "playing" : "paused"}
                subject="agent tour"
                onToggle={() => setPlaying((p) => !p)}
              />
            )}
          </div>
          <div id={detailId} aria-live="polite" className="p-6 sm:p-7">
            <div key={role.id} className="animate-fade-up">
              <div className="flex items-center justify-between gap-3">
                <p className="text-eyebrow">
                  Agent {active + 1} of {agentRoles.length}
                </p>
                <StatusBadge status="planned" />
              </div>
              <h3 className="mt-3 text-2xl text-fg">{role.name}</h3>
              <p className="mt-2 leading-relaxed text-muted">{role.responsibilities}</p>
              <div className="mt-5 flex items-start gap-3 rounded-xl border border-line bg-surface-2/60 p-4">
                <LockKeyhole
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  strokeWidth={1.8}
                />
                <div>
                  <p className="text-[13px] font-medium text-fg">Authority boundary</p>
                  <p className="mt-1 text-[14px] leading-relaxed text-muted">{role.boundary}</p>
                </div>
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-4 text-[13px]">
                <div>
                  <dt className="text-subtle">Typical state</dt>
                  <dd className="mt-1 font-mono text-fg">{agentStateLabel[role.state]}</dd>
                </div>
                <div>
                  <dt className="text-subtle">Hands work to</dt>
                  <dd className="mt-1 font-mono text-fg">{next.name}</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
        <p className="mt-4 text-[13px] leading-relaxed text-subtle">
          The coordinator delegates; it cannot grant permissions. High-risk changes still need a
          different person or role to approve them, and an agent review never replaces a required
          human review.
        </p>
      </div>
    </div>
  );
}
