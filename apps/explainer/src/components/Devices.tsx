import type { ReactNode } from "react";
import { Sheen } from "./Light";
import { Group, Plane } from "./Stage";

/**
 * Device mockups for a Stage, drawn entirely in CSS so they stay sharp at 4K. They are generic
 * shapes, not any manufacturer's product. `screen` is laid out at `sw` x `sh` logical pixels and
 * scaled to the panel.
 */

const SHELL = "linear-gradient(160deg, #2a2c35 0%, #17181e 38%, #101116 100%)";
const EDGE = "1px solid rgb(255 255 255 / 0.09)";

interface ScreenProps {
  w: number;
  h: number;
  sw: number;
  sh: number;
  radius: number;
  on: number;
  children: ReactNode;
  sheen?: number;
}

function Screen({ w, h, sw, sh, radius, on, children, sheen = 1 }: ScreenProps) {
  const k = Math.min(w / sw, h / sh);
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: w,
        height: h,
        borderRadius: radius,
        overflow: "hidden",
        background: "#07080b",
      }}
    >
      <div
        style={{
          width: sw,
          height: sh,
          transform: `scale(${k})`,
          transformOrigin: "0 0",
          opacity: on,
        }}
      >
        {children}
      </div>
      <Sheen radius={radius} strength={sheen} />
    </div>
  );
}

interface DeviceProps {
  x?: number;
  /** World y of the surface the device stands on. */
  y?: number;
  z?: number;
  ry?: number;
  rx?: number;
  /** Outer width in world units. */
  w: number;
  /** Logical size of the screen content. */
  sw?: number;
  sh?: number;
  /** Screen content. */
  children: ReactNode;
  /** Colour of the light the screen throws on its surroundings. */
  glow?: string;
  /** 0..1 screen power, for a switch-on. */
  on?: number;
  /** Applied to every surface of the device (a Group cannot carry them). */
  opacity?: number;
  blur?: number;
}

/** An open laptop standing on the surface at `y`, hinge toward the back. */
export function Laptop({
  x = 0,
  y = 0,
  z = 0,
  ry = 0,
  rx = 0,
  w,
  sw = 1600,
  sh = 1000,
  children,
  glow = "rgb(143 128 255)",
  on = 1,
  opacity = 1,
  blur,
  lid = 14,
}: DeviceProps & { /** Degrees the lid leans back from vertical. */ lid?: number }) {
  const bezel = w * 0.012;
  const chin = w * 0.018;
  const innerW = w - bezel * 2;
  const innerH = (innerW * sh) / sw;
  const lidH = innerH + bezel + chin;
  const depth = w * 0.64;
  return (
    <Group x={x} y={y} z={z} ry={ry} rx={rx}>
      {/* Contact shadow and screen spill on the desk. */}
      <Plane
        y={6}
        z={depth * 0.42}
        w={w * 1.5}
        h={depth * 1.7}
        rx={90}
        style={{
          background: `radial-gradient(ellipse 46% 42% at 50% 46%, rgb(0 0 0 / 0.75), transparent 70%), radial-gradient(ellipse 40% 30% at 50% 22%, color-mix(in srgb, ${glow} 26%, transparent), transparent 72%)`,
        }}
        opacity={0.9 * opacity}
        blur={blur}
      />
      {/* Keyboard deck. */}
      <Plane
        opacity={opacity}
        blur={blur}
        y={depth / 2}
        w={w}
        h={depth}
        rx={86}
        pivot="50% 0%"
        style={{
          borderRadius: `${w * 0.008}px ${w * 0.008}px ${w * 0.03}px ${w * 0.03}px`,
          background: SHELL,
          border: EDGE,
          boxShadow: "inset 0 2px 0 rgb(255 255 255 / 0.08)",
        }}
      >
        <div
          style={{
            position: "absolute",
            left: "6%",
            right: "6%",
            top: "8%",
            height: "50%",
            borderRadius: w * 0.008,
            background: "#0b0c10",
            backgroundImage:
              "linear-gradient(rgb(255 255 255 / 0.055) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / 0.055) 1px, transparent 1px)",
            backgroundSize: `${w * 0.058}px ${depth * 0.098}px`,
            boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.05)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: "34%",
            right: "34%",
            top: "64%",
            height: "28%",
            borderRadius: w * 0.008,
            background: "rgb(255 255 255 / 0.025)",
            boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.06)",
          }}
        />
        {/* Light from the screen falling on the deck. */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "inherit",
            background: `linear-gradient(to bottom, color-mix(in srgb, ${glow} ${Math.round(22 * on)}%, transparent), transparent 46%)`,
          }}
        />
      </Plane>
      {/* Lid. */}
      <Plane
        opacity={opacity}
        blur={blur}
        y={-lidH / 2}
        w={w}
        h={lidH}
        rx={lid}
        pivot="50% 100%"
        style={{
          borderRadius: `${w * 0.016}px ${w * 0.016}px ${w * 0.006}px ${w * 0.006}px`,
          background: SHELL,
          border: EDGE,
          boxShadow: `0 0 ${w * 0.09}px -${w * 0.02}px color-mix(in srgb, ${glow} ${Math.round(46 * on)}%, transparent)`,
        }}
      >
        <div
          style={{ position: "absolute", left: bezel, top: bezel, width: innerW, height: innerH }}
        >
          <Screen w={innerW} h={innerH} sw={sw} sh={sh} radius={w * 0.006} on={on}>
            {children}
          </Screen>
        </div>
      </Plane>
    </Group>
  );
}

/** A desktop display on a stand. */
export function Monitor({
  x = 0,
  y = 0,
  z = 0,
  ry = 0,
  rx = 0,
  w,
  sw = 1920,
  sh = 1080,
  children,
  glow = "rgb(143 128 255)",
  on = 1,
  opacity = 1,
  blur,
  stand = 150,
}: DeviceProps & { /** Height of the neck between the foot and the panel. */ stand?: number }) {
  const bezel = w * 0.008;
  const chin = w * 0.014;
  const innerW = w - bezel * 2;
  const innerH = (innerW * sh) / sw;
  const panelH = innerH + bezel + chin;
  return (
    <Group x={x} y={y} z={z} ry={ry} rx={rx}>
      <Plane
        y={4}
        z={40}
        w={w * 1.3}
        h={w * 0.7}
        rx={90}
        opacity={0.9 * opacity}
        blur={blur}
        style={{
          background: `radial-gradient(ellipse 34% 30% at 50% 44%, rgb(0 0 0 / 0.7), transparent 70%), radial-gradient(ellipse 46% 40% at 50% 40%, color-mix(in srgb, ${glow} 20%, transparent), transparent 72%)`,
        }}
      />
      {/* Foot and neck. */}
      <Plane
        opacity={opacity}
        blur={blur}
        y={-2}
        z={10}
        w={w * 0.3}
        h={w * 0.16}
        rx={90}
        style={{ borderRadius: w * 0.02, background: SHELL, border: EDGE }}
      />
      <Plane
        opacity={opacity}
        blur={blur}
        y={-(stand + 30) / 2}
        z={-18}
        w={w * 0.055}
        h={stand + 30}
        style={{ background: "linear-gradient(90deg, #111217, #23252d 50%, #111217)" }}
      />
      {/* Panel. */}
      <Plane
        opacity={opacity}
        blur={blur}
        y={-(stand + panelH / 2)}
        w={w}
        h={panelH}
        style={{
          borderRadius: w * 0.008,
          background: SHELL,
          border: EDGE,
          boxShadow: `0 0 ${w * 0.1}px -${w * 0.02}px color-mix(in srgb, ${glow} ${Math.round(50 * on)}%, transparent), 0 ${w * 0.03}px ${w * 0.06}px -${w * 0.02}px rgb(0 0 0 / 0.8)`,
        }}
      >
        <div
          style={{ position: "absolute", left: bezel, top: bezel, width: innerW, height: innerH }}
        >
          <Screen w={innerW} h={innerH} sw={sw} sh={sh} radius={w * 0.004} on={on}>
            {children}
          </Screen>
        </div>
      </Plane>
    </Group>
  );
}

/** A phone held upright, centred on (x, y, z). */
export function Phone({
  x = 0,
  y = 0,
  z = 0,
  ry = 0,
  rx = 0,
  w,
  sw = 390,
  sh = 844,
  children,
  glow = "rgb(143 128 255)",
  on = 1,
  opacity = 1,
  blur,
}: DeviceProps) {
  const bezel = w * 0.035;
  const innerW = w - bezel * 2;
  const innerH = (innerW * sh) / sw;
  const h = innerH + bezel * 2;
  return (
    <Group x={x} y={y} z={z} ry={ry} rx={rx}>
      <Plane
        opacity={opacity}
        blur={blur}
        w={w}
        h={h}
        style={{
          borderRadius: w * 0.15,
          background: SHELL,
          border: EDGE,
          boxShadow: `0 0 ${w * 0.5}px -${w * 0.1}px color-mix(in srgb, ${glow} ${Math.round(55 * on)}%, transparent), 0 ${w * 0.12}px ${w * 0.22}px -${w * 0.08}px rgb(0 0 0 / 0.85)`,
        }}
      >
        <div
          style={{ position: "absolute", left: bezel, top: bezel, width: innerW, height: innerH }}
        >
          <Screen w={innerW} h={innerH} sw={sw} sh={sh} radius={w * 0.115} on={on} sheen={0.7}>
            {children}
          </Screen>
        </div>
      </Plane>
    </Group>
  );
}

/** A dark desk surface with a soft specular band, to stand devices on. */
export function Desk({
  y,
  z = 200,
  w = 5200,
  d = 2600,
  tint = "rgb(143 128 255)",
}: {
  y: number;
  z?: number;
  w?: number;
  d?: number;
  tint?: string;
}) {
  return (
    <Plane
      y={y}
      z={z}
      w={w}
      h={d}
      rx={90}
      style={{
        background: `radial-gradient(ellipse 30% 46% at 50% 34%, color-mix(in srgb, ${tint} 13%, transparent), transparent 70%), linear-gradient(180deg, #0a0b0f 0%, #0e0f14 40%, #08090c 100%)`,
        maskImage: "radial-gradient(ellipse 50% 50% at 50% 46%, black 30%, transparent 70%)",
      }}
    />
  );
}
