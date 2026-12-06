"use client";

import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useRef } from "react";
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
 *
 * It also writes its state to the enclosing preview region as `data-motion-state`; globals.css
 * pauses every CSS animation inside a paused or finished region (carets, spinners, dash flows),
 * so one control stops all motion in its demo.
 */
export function MotionToggle({ state, onToggle, subject, className }: MotionToggleProps) {
  const Icon = state === "playing" ? Pause : state === "paused" ? Play : RotateCcw;
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const region = ref.current?.closest("[data-preview-region]");
    if (!region) return;
    region.setAttribute("data-motion-state", state);
    return () => region.removeAttribute("data-motion-state");
  }, [state]);
  return (
    <button
      ref={ref}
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
