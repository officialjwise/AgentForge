"use client";

import { useEffect, useState } from "react";
import { useHydrated } from "./useHydrated";
import { useInView } from "./useInView";
import { useReducedMotion } from "./useReducedMotion";

interface StoryClockOptions {
  /** Length of the story in milliseconds. */
  end: number;
  /** Tick length in milliseconds. */
  tick?: number;
  /** Start again from zero instead of stopping at the end. */
  loop?: boolean;
  /**
   * The moment shown before hydration, without JavaScript and under reduced motion. Defaults to
   * the end, so the complete state is what crawlers, no-JS visitors and reduced-motion users see.
   */
  staticAt?: number;
}

export type StoryMode = "init" | "motion" | "static";

/**
 * Shared clock for scripted demos. It only ticks while the demo is on screen, playing and
 * motion is allowed. Under reduced motion it holds a single complete moment, and the caller
 * can still seek with `setT` (for chapter buttons).
 */
export function useStoryClock({ end, tick = 100, loop = false, staticAt }: StoryClockOptions) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  const { ref, inView } = useInView<HTMLDivElement>();
  const rest = staticAt ?? end;
  const [t, setT] = useState(rest);
  const [mode, setMode] = useState<StoryMode>("init");
  const [playing, setPlaying] = useState(true);

  // Render-time adjustment once the real motion preference is known (no effect pass).
  if (hydrated && reduced && mode !== "static") {
    setMode("static");
    setT(rest);
  } else if (hydrated && !reduced && mode !== "motion") {
    setMode("motion");
    setT(0);
  }

  const finished = !loop && t >= end;
  const running = mode === "motion" && inView && playing && !finished;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setT((p) => {
        const n = p + tick;
        if (n < end) return n;
        return loop ? 0 : end;
      });
    }, tick);
    return () => window.clearInterval(id);
  }, [running, tick, end, loop]);

  const toggle = () => {
    if (finished) {
      setT(0);
      setPlaying(true);
      return;
    }
    setPlaying((p) => !p);
  };

  const motionState: "playing" | "paused" | "finished" = finished
    ? "finished"
    : playing
      ? "playing"
      : "paused";

  return { ref, inView, t, setT, mode, playing, setPlaying, finished, toggle, motionState };
}

/** Progress of `t` through the window [from, to], clamped to 0..1. */
export function progress(t: number, from: number, to: number) {
  if (t <= from) return 0;
  if (t >= to) return 1;
  return (t - from) / (to - from);
}
