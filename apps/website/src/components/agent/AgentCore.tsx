import { useId } from "react";
import { cn } from "@/lib/cn";

export type AgentState =
  | "idle"
  | "thinking"
  | "planning"
  | "reading"
  | "coding"
  | "testing"
  | "reviewing"
  | "awaiting"
  | "done";

export const agentStateLabel: Record<AgentState, string> = {
  idle: "Idle",
  thinking: "Thinking",
  planning: "Planning",
  reading: "Reading",
  coding: "Coding",
  testing: "Testing",
  reviewing: "Reviewing",
  awaiting: "Awaiting approval",
  done: "Done",
};

interface AgentCoreProps {
  state?: AgentState;
  /** Rendered size in pixels (square). */
  size?: number;
  /** Compact head-only rendering for small status indicators. */
  compact?: boolean;
  /** Gentle floating motion for hero placements. */
  float?: boolean;
  className?: string;
  /** Accessible name. Omit to render as decoration (aria-hidden). */
  label?: string;
}

/**
 * The Forge agent: an original, geometric robot head drawn in SVG. A rounded cube with a dark
 * visor and two light "eyes" whose shape, color and motion communicate the agent's state.
 * All motion is CSS (see globals.css, .agent-core) and stops under reduced motion.
 */
export function AgentCore({
  state = "idle",
  size = 200,
  compact = false,
  float = false,
  className,
  label,
}: AgentCoreProps) {
  const uid = useId().replace(/:/g, "");
  const id = (name: string) => `${name}-${uid}`;

  return (
    <svg
      viewBox={compact ? "66 70 120 104" : "20 20 210 220"}
      width={size}
      height={compact ? (size * 104) / 120 : (size * 220) / 210}
      data-state={state}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("agent-core overflow-visible", className)}
    >
      <defs>
        <linearGradient id={id("side")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#cfcaf7" />
          <stop offset="0.5" stopColor="#6d68a6" />
          <stop offset="1" stopColor="#24233f" />
        </linearGradient>
        <linearGradient id={id("front")} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#272842" />
          <stop offset="0.5" stopColor="#15162a" />
          <stop offset="1" stopColor="#0b0c17" />
        </linearGradient>
        <linearGradient id={id("rim")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="0.35" stopColor="#ffffff" stopOpacity="0.06" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id("visor")} cx="0.5" cy="0.45" r="0.7">
          <stop offset="0" stopColor="var(--agent-eye)" stopOpacity="0.22" />
          <stop offset="0.6" stopColor="#05060b" stopOpacity="0.2" />
          <stop offset="1" stopColor="#05060b" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id("eyeglow")} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--agent-eye)" stopOpacity="0.75" />
          <stop offset="1" stopColor="var(--agent-eye)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id("halo")} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--agent-eye)" stopOpacity="0.45" />
          <stop offset="1" stopColor="var(--agent-eye)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id("scan")} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--agent-eye)" stopOpacity="0" />
          <stop offset="0.5" stopColor="var(--agent-eye)" stopOpacity="0.65" />
          <stop offset="1" stopColor="var(--agent-eye)" stopOpacity="0" />
        </linearGradient>
        <clipPath id={id("visorclip")}>
          <rect x="82" y="92" width="100" height="70" rx="24" />
        </clipPath>
      </defs>

      {/* Floor halo: the state color pooled under the floating head. */}
      {compact ? null : (
        <ellipse
          className="agent-halo"
          cx="128"
          cy="222"
          rx="62"
          ry="10"
          fill={`url(#${id("halo")})`}
        />
      )}

      <g className={cn("agent-body", float && "agent-float")}>
        {compact ? null : (
          <>
            {/* Depth: the lit side of the cube, offset down and to the left. */}
            <rect x="50" y="72" width="136" height="126" rx="38" fill={`url(#${id("side")})`} />
            {/* Top nubs */}
            <rect x="92" y="62" width="14" height="14" rx="6" fill="#2e2f4d" />
            <rect x="150" y="62" width="14" height="14" rx="6" fill="#2e2f4d" />
            <circle className="agent-led" cx="157" cy="66" r="2.6" fill="var(--agent-eye)" />
            {/* Thruster pods */}
            <ellipse cx="104" cy="200" rx="16" ry="9" fill="#1b1c33" />
            <ellipse cx="160" cy="200" rx="16" ry="9" fill="#1b1c33" />
            <ellipse
              className="agent-thrust"
              cx="104"
              cy="207"
              rx="10"
              ry="3"
              fill="var(--agent-eye)"
              opacity="0.5"
            />
            <ellipse
              className="agent-thrust"
              cx="160"
              cy="207"
              rx="10"
              ry="3"
              fill="var(--agent-eye)"
              opacity="0.5"
            />
            {/* Side ports */}
            <circle cx="60" cy="118" r="3" fill="#3b3a63" />
            <circle cx="60" cy="150" r="3" fill="#3b3a63" />
          </>
        )}

        {/* Front face */}
        <rect x="66" y="70" width="132" height="126" rx="36" fill={`url(#${id("front")})`} />
        <rect
          x="66.75"
          y="70.75"
          width="130.5"
          height="124.5"
          rx="35.25"
          fill="none"
          stroke={`url(#${id("rim")})`}
          strokeWidth="1.5"
        />

        {/* Visor */}
        <rect x="82" y="92" width="100" height="70" rx="24" fill="#04050a" />
        <rect x="82" y="92" width="100" height="70" rx="24" fill={`url(#${id("visor")})`} />
        <rect
          x="82.5"
          y="92.5"
          width="99"
          height="69"
          rx="23.5"
          fill="none"
          stroke="#ffffff"
          strokeOpacity="0.08"
        />

        <g clipPath={`url(#${id("visorclip")})`}>
          {/* Scan sweep, visible while testing or reading */}
          <rect
            className="agent-scan"
            x="82"
            y="92"
            width="34"
            height="70"
            fill={`url(#${id("scan")})`}
          />

          <g className="agent-eyes">
            <ellipse
              className="agent-eyeglow"
              cx="111"
              cy="124"
              rx="28"
              ry="20"
              fill={`url(#${id("eyeglow")})`}
            />
            <ellipse
              className="agent-eyeglow"
              cx="153"
              cy="124"
              rx="28"
              ry="20"
              fill={`url(#${id("eyeglow")})`}
            />
            {/* Half-disc eyes with a flat lower edge */}
            <path
              className="agent-eye"
              d="M96.5 132 A14.5 14.5 0 0 1 125.5 132 Z"
              fill="var(--agent-eye)"
            />
            <path
              className="agent-eye"
              d="M138.5 132 A14.5 14.5 0 0 1 167.5 132 Z"
              fill="var(--agent-eye)"
            />
            {/* Done: content arcs */}
            <path
              className="agent-eye-happy"
              d="M101 128 Q111 117 121 128"
              fill="none"
              stroke="var(--agent-eye)"
              strokeWidth="4.5"
              strokeLinecap="round"
            />
            <path
              className="agent-eye-happy"
              d="M143 128 Q153 117 163 128"
              fill="none"
              stroke="var(--agent-eye)"
              strokeWidth="4.5"
              strokeLinecap="round"
            />
          </g>
        </g>

        {/* Speaker grille */}
        <g opacity="0.55">
          <rect x="118" y="174" width="28" height="2.5" rx="1.25" fill="#4a4b70" />
          <rect x="122" y="180" width="20" height="2.5" rx="1.25" fill="#3a3b5c" />
        </g>
      </g>
    </svg>
  );
}
