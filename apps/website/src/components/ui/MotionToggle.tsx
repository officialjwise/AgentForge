"use client";

import { Pause, Play, RotateCcw } from "lucide-react";
import { cn } from "@/lib/cn";

type MotionState = "playing" | "paused" | "finished";

interface MotionToggleProps {
  state: MotionState;
  onToggle: () => void;
  /** What the control animates, used in the accessible name, e.g. "lifecycle demo". */
  subject: string;
  className?: string;
}

const verb: Record<MotionState, string> = {
  playing: "Pause",
  paused: "Play",
  finished: "Replay",
};

/**
 * Pause, play or replay control for any animation that starts on its own and runs longer than
 * five seconds (WCAG 2.2.2). The visible verb is the start of the accessible name.
 */
export function MotionToggle({ state, onToggle, subject, className }: MotionToggleProps) {
  const Icon = state === "playing" ? Pause : state === "paused" ? Play : RotateCcw;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`${verb[state]} the ${subject}`}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-muted transition-colors hover:border-line-strong hover:text-fg",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3" strokeWidth={2} />
      {verb[state]}
    </button>
  );
}
