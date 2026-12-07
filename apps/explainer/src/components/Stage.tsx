import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { easeInOut } from "../lib/motion";

/**
 * A small CSS 3D camera rig. World units are film pixels with the origin at the centre of the
 * 1920 x 1080 frame: +x right, +y down, +z toward the viewer. Everything is real DOM on 3D planes,
 * so text and vectors stay sharp at any render scale (the 4K master renders at scale 2).
 *
 * Do not put `opacity`, `filter`, `overflow`, `mask` or `clip-path` on a <Group>: those flatten
 * its children. Put them on a leaf <Plane> instead.
 */
export interface Cam {
  /** Point the camera looks at (truck and pedestal). */
  x: number;
  y: number;
  /** Dolly toward the scene: positive is closer. */
  z: number;
  /**
   * World z of the look-at point. Pitch and yaw orbit this point, so a camera that travels
   * through depth sets `tz` to the plane it is passing and leaves `z` for the framing.
   */
  tz: number;
  /**
   * Pitch, yaw and roll in degrees, orbiting the look-at point. Positive `rx` raises the camera
   * so it looks down (far things move up the frame); a Plane with `rx={cam.rx}` faces the lens.
   */
  rx: number;
  ry: number;
  rz: number;
}

export const CAM0: Cam = { x: 0, y: 0, z: 0, tz: 0, rx: 0, ry: 0, rz: 0 };

interface StageProps {
  cam?: Partial<Cam>;
  /** Distance of the lens from the z = 0 plane. Smaller is a wider, more dramatic lens. */
  perspective?: number;
  children: ReactNode;
  style?: CSSProperties;
  origin?: string;
}

export function Stage({
  cam,
  perspective = 2000,
  children,
  style,
  origin = "50% 50%",
}: StageProps) {
  const c = { ...CAM0, ...cam };
  return (
    <AbsoluteFill style={{ perspective, perspectiveOrigin: origin, overflow: "hidden", ...style }}>
      <div
        style={{
          position: "absolute",
          left: 960,
          top: 540,
          width: 0,
          height: 0,
          transformStyle: "preserve-3d",
          transform: `translateZ(${c.z}px) rotateZ(${c.rz}deg) rotateX(${-c.rx}deg) rotateY(${c.ry}deg) translate3d(${-c.x}px, ${-c.y}px, ${-c.tz}px)`,
        }}
      >
        {children}
      </div>
    </AbsoluteFill>
  );
}

interface PlaneProps {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  w: number;
  h: number;
  /** Uniform scale. */
  s?: number;
  opacity?: number;
  blur?: number;
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
  /** Transform origin, default the centre. */
  pivot?: string;
}

/** A flat surface in the world, centred on (x, y, z). Opacity and blur are safe here. */
export function Plane({
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  w,
  h,
  s = 1,
  opacity,
  blur,
  children,
  style,
  className,
  pivot,
}: PlaneProps) {
  if (opacity !== undefined && opacity <= 0.001) return null;
  return (
    <div
      className={className}
      style={{
        position: "absolute",
        left: -w / 2,
        top: -h / 2,
        width: w,
        height: h,
        transformOrigin: pivot,
        transform: `translate3d(${x}px, ${y}px, ${z}px) rotateY(${ry}deg) rotateX(${rx}deg) rotateZ(${rz}deg) scale(${s})`,
        opacity: opacity !== undefined && opacity < 0.999 ? opacity : undefined,
        filter: blur !== undefined && blur > 0.25 ? `blur(${blur.toFixed(2)}px)` : undefined,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

interface GroupProps {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  s?: number;
  children: ReactNode;
}

/** A transform node that keeps its children in 3D. */
export function Group({
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  s = 1,
  children,
}: GroupProps) {
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        transformStyle: "preserve-3d",
        transform: `translate3d(${x}px, ${y}px, ${z}px) rotateY(${ry}deg) rotateX(${rx}deg) rotateZ(${rz}deg) scale(${s})`,
      }}
    >
      {children}
    </div>
  );
}

/** Depth-of-field blur in px for something `distance` world units from the focal plane. */
export function dof(distance: number, strength = 0.011, max = 16): number {
  return Math.min(max, Math.abs(distance) * strength);
}

/** Fade for objects the camera is about to pass: 1 while far, 0 just before the lens. */
export function nearFade(zView: number, perspective = 2000, start = 0.35, end = 0.72): number {
  return interpolate(zView, [perspective * start, perspective * end], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
}

/** Multi-keyframe value: `pts` are [frame, value] pairs, eased between each pair. */
export function keys(frame: number, pts: Array<[number, number]>, easing = easeInOut): number {
  if (pts.length === 1) return pts[0]![1];
  return interpolate(
    frame,
    pts.map((p) => p[0]),
    pts.map((p) => p[1]),
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing },
  );
}

export type CamKey = { f: number } & Partial<Cam>;

/** Camera move through keyframes. A property keeps its last keyed value until keyed again. */
export function camPath(frame: number, pts: CamKey[], easing = easeInOut): Cam {
  const out: Cam = { ...CAM0 };
  for (const prop of ["x", "y", "z", "tz", "rx", "ry", "rz"] as const) {
    const keyed = pts.filter((p) => p[prop] !== undefined);
    if (keyed.length === 0) continue;
    out[prop] = keys(
      frame,
      keyed.map((p) => [p.f, p[prop] as number]),
      easing,
    );
  }
  return out;
}

/** Slow organic drift, so a held shot never looks frozen. Deterministic per frame. */
export function sway(frame: number, amount = 1, seed = 0): Pick<Cam, "x" | "y" | "rx" | "ry"> {
  const t = frame + seed * 97;
  return {
    x: Math.sin(t / 71) * 9 * amount,
    y: Math.cos(t / 89) * 6 * amount,
    rx: Math.sin(t / 113) * 0.35 * amount,
    ry: Math.cos(t / 97) * 0.5 * amount,
  };
}

export function addCam(a: Cam, b: Partial<Cam>): Cam {
  return {
    x: a.x + (b.x ?? 0),
    y: a.y + (b.y ?? 0),
    z: a.z + (b.z ?? 0),
    tz: a.tz + (b.tz ?? 0),
    rx: a.rx + (b.rx ?? 0),
    ry: a.ry + (b.ry ?? 0),
    rz: a.rz + (b.rz ?? 0),
  };
}
