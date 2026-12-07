import { Easing, interpolate, spring } from "remotion";
import { FPS } from "../timeline";

/** Token easings from packages/ui/src/tokens.css (--af-ease-out, --af-ease-in-out). */
export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1);
export const easeIn = Easing.bezier(0.5, 0, 0.75, 0);

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0..1 progress of `frame` through [at, at + duration], eased. */
export function prog(frame: number, at: number, duration: number, easing = easeOut): number {
  return interpolate(frame, [at, at + Math.max(1, duration)], [0, 1], { ...clamp, easing });
}

/** Critically damped spring from 0 to 1 starting at `at`. */
export function rise(frame: number, at: number, stiffness = 120, damping = 22, mass = 1): number {
  return spring({ frame: frame - at, fps: FPS, config: { stiffness, damping, mass } });
}

/** Linear map with clamping. */
export function map(frame: number, input: [number, number], output: [number, number]): number {
  return interpolate(frame, input, output, clamp);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Entrance style: fade, lift and un-blur as `p` goes 0 to 1. */
export function enter(p: number, distance = 28, blur = 10): React.CSSProperties {
  return {
    opacity: p,
    transform: `translateY(${(1 - p) * distance}px)`,
    filter: p < 0.999 ? `blur(${(1 - p) * blur}px)` : undefined,
  };
}

/** Exit style: fade and blur as `p` goes 0 to 1. */
export function leave(p: number, blur = 8, scale = 0.985): React.CSSProperties {
  return {
    opacity: 1 - p,
    transform: `scale(${lerp(1, scale, p)})`,
    filter: p > 0.001 ? `blur(${p * blur}px)` : undefined,
  };
}

/** Typewriter: number of characters of `text` visible at `frame`, typing `cps` chars/second. */
export function typed(text: string, frame: number, at: number, cps = 40): string {
  const n = Math.floor(Math.max(0, frame - at) * (cps / FPS));
  return text.slice(0, Math.min(text.length, n));
}
