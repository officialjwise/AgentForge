import { AbsoluteFill, interpolateColors, useCurrentFrame } from "remotion";
import { scenes, type SceneId } from "../timeline";

/** Glow color per scene: accent violet by default, tinted where the story changes mood. */
const tint: Record<SceneId, string> = {
  open: "#5a5c8c",
  title: "#8f80ff",
  lifecycle: "#8f80ff",
  plan: "#7f9cff",
  design: "#8f80ff",
  build: "#7f9cff",
  surfaces: "#8f80ff",
  mcp: "#9b8cff",
  deploy: "#6fa8ff",
  sensor: "#4fc3e0",
  shield: "#f47b7b",
  forensics: "#f0a35e",
  governance: "#f2c063",
  closing: "#8f80ff",
};

const stops = scenes.map((s) => s.startFrame);
const colors = scenes.map((s) => tint[s.id]);

// Static film grain: dithers the dark gradients so the web encode does not band.
const grain = `url("data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0.55 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`,
)}")`;

export function Backdrop() {
  const frame = useCurrentFrame();
  const glow = interpolateColors(
    frame,
    stops.flatMap((s, i) => (i === 0 ? [s] : [s - 12, s + 12])),
    colors.flatMap((c, i) => (i === 0 ? [c] : [colors[i - 1]!, c])),
  );
  const drift = Math.sin(frame / 260) * 90;
  const breathe = 0.85 + Math.sin(frame / 150) * 0.15;
  return (
    <AbsoluteFill style={{ background: "var(--af-color-bg)" }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 1300px 620px at ${960 + drift}px -120px, ${glow}38, transparent 70%)`,
          opacity: breathe,
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 900px 520px at ${1600 - drift}px 1180px, ${glow}1c, transparent 70%)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage: "radial-gradient(rgb(255 255 255 / 0.11) 1.3px, transparent 1.4px)",
          backgroundSize: "34px 34px",
          backgroundPosition: `${(frame * 0.12) % 34}px ${(frame * 0.06) % 34}px`,
          maskImage: "radial-gradient(ellipse 62% 58% at 50% 42%, black 10%, transparent 78%)",
          opacity: 0.55,
        }}
      />
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse 85% 85% at 50% 45%, transparent 55%, rgb(0 0 0 / 0.55))",
        }}
      />
      <AbsoluteFill style={{ backgroundImage: grain, opacity: 0.06, mixBlendMode: "overlay" }} />
    </AbsoluteFill>
  );
}
