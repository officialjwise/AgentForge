import type { CSSProperties } from "react";
import { random } from "remotion";
import { Plane } from "./Stage";

/** Glass reflection for a screen: a soft diagonal highlight. Fill the parent with it. */
export function Sheen({ radius = 0, strength = 1 }: { radius?: number; strength?: number }) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        borderRadius: radius,
        pointerEvents: "none",
        background: `linear-gradient(118deg, rgb(255 255 255 / ${0.09 * strength}) 0%, rgb(255 255 255 / ${0.025 * strength}) 22%, rgb(255 255 255 / 0) 38%, rgb(255 255 255 / 0) 78%, rgb(255 255 255 / ${0.03 * strength}) 100%)`,
      }}
    />
  );
}

/**
 * A band of light that crosses its parent once as `p` goes 0 to 1. The parent must clip
 * (`overflow: hidden`).
 */
export function Sweep({
  p,
  angle = 18,
  color = "rgb(255 255 255 / 0.22)",
  width = 34,
}: {
  p: number;
  angle?: number;
  color?: string;
  /** Band width in percent of the parent width. */
  width?: number;
}) {
  if (p <= 0 || p >= 1) return null;
  return (
    <div
      style={{
        position: "absolute",
        top: "-30%",
        bottom: "-30%",
        left: `${-width + p * (100 + width * 2) - width}%`,
        width: `${width}%`,
        transform: `skewX(${-angle}deg)`,
        background: `linear-gradient(90deg, transparent, ${color}, transparent)`,
        pointerEvents: "none",
        mixBlendMode: "screen",
      }}
    />
  );
}

/** Anamorphic streak: a long, thin, soft highlight for moments of impact. */
export function Flare({
  x,
  y,
  w = 900,
  h = 6,
  color = "rgb(170 158 255)",
  opacity = 1,
  style,
}: {
  x: number;
  y: number;
  w?: number;
  h?: number;
  color?: string;
  opacity?: number;
  style?: CSSProperties;
}) {
  if (opacity <= 0.002) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: x - w / 2,
        top: y - h * 6,
        width: w,
        height: h * 12,
        opacity,
        pointerEvents: "none",
        mixBlendMode: "screen",
        ...style,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(ellipse 50% 50% at 50% 50%, ${color}, transparent 70%)`,
          filter: `blur(${h * 2.4}px)`,
          opacity: 0.55,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: "50%",
          height: h,
          marginTop: -h / 2,
          borderRadius: h,
          background: `linear-gradient(90deg, transparent, ${color} 30%, #fff 50%, ${color} 70%, transparent)`,
          filter: `blur(${h * 0.5}px)`,
        }}
      />
    </div>
  );
}

/** Soft radial light, for screen spill, practical lamps and backlight. Lives in a Stage. */
export function Glow({
  x = 0,
  y = 0,
  z = 0,
  w,
  h,
  color,
  opacity = 1,
  rx = 0,
  ry = 0,
}: {
  x?: number;
  y?: number;
  z?: number;
  w: number;
  h: number;
  color: string;
  opacity?: number;
  rx?: number;
  ry?: number;
}) {
  return (
    <Plane
      x={x}
      y={y}
      z={z}
      w={w}
      h={h}
      rx={rx}
      ry={ry}
      opacity={opacity}
      style={{
        background: `radial-gradient(ellipse 50% 50% at 50% 50%, ${color}, transparent 70%)`,
        pointerEvents: "none",
      }}
    />
  );
}

/** A floor that fades into the dark: a perspective grid with a soft reflection of the key light. */
export function Floor({
  y,
  z = 0,
  w = 5200,
  d = 4200,
  color = "rgb(143 128 255 / 0.2)",
  cell = 120,
  glow = "rgb(143 128 255 / 0.12)",
  opacity = 1,
}: {
  /** World y of the floor (positive is below the horizon). */
  y: number;
  z?: number;
  w?: number;
  d?: number;
  color?: string;
  cell?: number;
  glow?: string;
  opacity?: number;
}) {
  return (
    <Plane
      x={0}
      y={y}
      z={z}
      w={w}
      h={d}
      rx={90}
      opacity={opacity}
      style={{
        backgroundImage: `radial-gradient(ellipse 34% 40% at 50% 50%, ${glow}, transparent 70%), linear-gradient(${color} 1.5px, transparent 1.5px), linear-gradient(90deg, ${color} 1.5px, transparent 1.5px)`,
        backgroundSize: `100% 100%, ${cell}px ${cell}px, ${cell}px ${cell}px`,
        maskImage: "radial-gradient(ellipse 50% 50% at 50% 50%, black 8%, transparent 68%)",
        pointerEvents: "none",
      }}
    />
  );
}

/**
 * Out-of-focus points of light, as a far background layer in a Stage. Each disc drifts slowly;
 * positions are deterministic.
 */
export function Bokeh({
  frame,
  seed = "bokeh",
  count = 26,
  z = -2600,
  w = 6400,
  h = 3200,
  colors = ["rgb(143 128 255)", "rgb(127 176 255)", "rgb(240 163 94)"],
  opacity = 0.5,
  size = [60, 190],
  y = 0,
  boost = 1,
}: {
  frame: number;
  seed?: string;
  count?: number;
  z?: number;
  w?: number;
  h?: number;
  colors?: string[];
  opacity?: number;
  size?: [number, number];
  y?: number;
  /** Multiplies each disc's brightness, for lights that are the subject of the shot. */
  boost?: number;
}) {
  if (opacity <= 0.002) return null;
  return (
    <Plane x={0} y={y} z={z} w={w} h={h} opacity={opacity} style={{ pointerEvents: "none" }}>
      {Array.from({ length: count }, (_, i) => {
        const r = (k: string) => random(`${seed}-${i}-${k}`);
        const s = size[0] + r("s") * (size[1] - size[0]);
        const px = r("x") * w + Math.sin(frame / (140 + r("fx") * 120) + i) * 40;
        const py = r("y") * h + Math.cos(frame / (170 + r("fy") * 110) + i * 2) * 26;
        const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(frame / (38 + r("t") * 50) + i * 1.7));
        const c = colors[Math.floor(r("c") * colors.length)]!;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: px - s / 2,
              top: py - s / 2,
              width: s,
              height: s,
              borderRadius: "50%",
              background: `radial-gradient(circle, color-mix(in srgb, ${c} 60%, transparent) 0%, color-mix(in srgb, ${c} 38%, transparent) 55%, transparent 72%)`,
              opacity: Math.min(1, (0.16 + r("o") * 0.3) * tw * boost),
              filter: "blur(6px)",
            }}
          />
        );
      })}
    </Plane>
  );
}

/** Floating dust catching the light: small specks at many depths. Lives in a Stage. */
export function Dust({
  frame,
  seed = "dust",
  count = 46,
  spread = [3400, 1800, 2600],
  zOffset = 0,
  color = "rgb(200 195 255)",
  opacity = 1,
}: {
  frame: number;
  seed?: string;
  count?: number;
  /** Width, height and depth of the volume. */
  spread?: [number, number, number];
  zOffset?: number;
  color?: string;
  opacity?: number;
}) {
  if (opacity <= 0.002) return null;
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const r = (k: string) => random(`${seed}-${i}-${k}`);
        const x = (r("x") - 0.5) * spread[0] + Math.sin(frame / 90 + i) * 30;
        const y = (r("y") - 0.5) * spread[1] - ((frame * (0.12 + r("v") * 0.25)) % 400) + 200;
        const z = (r("z") - 0.5) * spread[2] + zOffset;
        const s = 3 + r("s") * 6;
        return (
          <Plane
            key={i}
            x={x}
            y={y}
            z={z}
            w={s}
            h={s}
            opacity={(0.12 + r("o") * 0.4) * opacity}
            blur={Math.abs(z - zOffset) / 520}
            style={{ borderRadius: "50%", background: color }}
          />
        );
      })}
    </>
  );
}

type V3 = [number, number, number];

/**
 * A line of light between two points in the world. Two crossed ribbons, so it stays visible
 * when it runs into depth. `p` draws it from a to b; `pulse` (0..1) places a bright travelling dot.
 */
export function Beam({
  a,
  b,
  p = 1,
  pulse,
  color = "rgb(143 128 255)",
  width = 2.5,
  opacity = 1,
  dashed = false,
  dotted = false,
}: {
  a: V3;
  b: V3;
  p?: number;
  pulse?: number;
  color?: string;
  width?: number;
  opacity?: number;
  dashed?: boolean;
  /** Short dots instead of dashes, for links whose nature is unknown. */
  dotted?: boolean;
}) {
  if (p <= 0.001 || opacity <= 0.002) return null;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const flat = Math.hypot(dx, dz);
  const len = Math.hypot(dx, dy, dz);
  const yaw = (Math.atan2(-dz, dx) * 180) / Math.PI;
  const pitch = (Math.atan2(dy, flat) * 180) / Math.PI;
  const ribbon: CSSProperties = {
    position: "absolute",
    left: 0,
    top: -width / 2,
    width: len * Math.min(1, p),
    height: width,
    borderRadius: width,
    background: dotted
      ? `repeating-linear-gradient(90deg, ${color} 0 ${width * 1.6}px, transparent ${width * 1.6}px ${width * 5}px)`
      : dashed
        ? `repeating-linear-gradient(90deg, ${color} 0 10px, transparent 10px 20px)`
        : `linear-gradient(90deg, color-mix(in srgb, ${color} 55%, transparent), ${color})`,
    boxShadow: dashed || dotted ? undefined : `0 0 ${width * 4}px ${color}`,
    opacity,
  };
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        transformStyle: "preserve-3d",
        transform: `translate3d(${a[0]}px, ${a[1]}px, ${a[2]}px) rotateY(${yaw}deg) rotateZ(${pitch}deg)`,
      }}
    >
      <div style={ribbon} />
      <div style={{ ...ribbon, transform: "rotateX(90deg)" }} />
      {pulse !== undefined && pulse > 0 && pulse < 1 ? (
        <div
          style={{
            position: "absolute",
            left: len * pulse - width * 3,
            top: -width * 3,
            width: width * 6,
            height: width * 6,
            borderRadius: "50%",
            background: `radial-gradient(circle, #fff 0%, ${color} 45%, transparent 72%)`,
            boxShadow: `0 0 ${width * 9}px ${color}`,
            opacity,
            transform: `rotateZ(${-pitch}deg) rotateY(${-yaw}deg)`,
          }}
        />
      ) : null}
    </div>
  );
}
