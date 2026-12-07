import type { ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { easeInOut, easeOut, lerp, prog } from "../lib/motion";
import { OVERLAP } from "../timeline";

/**
 * How a scene arrives and leaves. Paired across a boundary they read as one camera move:
 * `push` out + `push` in is a dolly through the old scene into the new one, `pull` the reverse,
 * `left`/`right`/`up` a truck or crane, `dissolve` a plain crossfade, `none` no treatment (the
 * scene handles its own first or last frames).
 */
export type Transition = "dissolve" | "push" | "pull" | "left" | "right" | "up" | "none";

interface SceneShellProps {
  /** Scene length without the transition overlap. */
  duration: number;
  children: ReactNode;
  enter?: Transition;
  exit?: Transition;
}

const IN_FRAMES = 22;

export function SceneShell({
  duration,
  children,
  enter = "dissolve",
  exit = "dissolve",
}: SceneShellProps) {
  const frame = useCurrentFrame();
  const pin = enter === "none" ? 1 : prog(frame, 0, IN_FRAMES, easeOut);
  const pout = exit === "none" ? 0 : prog(frame, duration, OVERLAP, easeInOut);

  let scale = 1;
  let x = 0;
  let y = 0;
  let blur = 0;
  const a = 1 - pin;
  if (enter === "dissolve") scale *= lerp(1.02, 1, pin);
  if (enter === "push") {
    scale *= lerp(0.8, 1, pin);
    blur += a * 14;
  }
  if (enter === "pull") {
    scale *= lerp(1.28, 1, pin);
    blur += a * 14;
  }
  if (enter === "left") x += a * 260;
  if (enter === "right") x -= a * 260;
  if (enter === "up") y += a * 180;

  if (exit === "dissolve") {
    scale *= lerp(1, 0.975, pout);
    blur += pout * 10;
  }
  if (exit === "push") {
    scale *= lerp(1, 1.4, pout);
    blur += pout * 18;
  }
  if (exit === "pull") {
    scale *= lerp(1, 0.78, pout);
    blur += pout * 14;
  }
  if (exit === "left") {
    x -= pout * 300;
    blur += pout * 8;
  }
  if (exit === "right") {
    x += pout * 300;
    blur += pout * 8;
  }
  if (exit === "up") {
    y -= pout * 200;
    blur += pout * 8;
  }

  return (
    <AbsoluteFill
      style={{
        opacity: Math.min(1, pin * 1.25) * (1 - pout),
        transform: `translate(${x}px, ${y}px) scale(${scale})`,
        filter: blur > 0.2 ? `blur(${blur.toFixed(2)}px)` : undefined,
      }}
    >
      {children}
    </AbsoluteFill>
  );
}
