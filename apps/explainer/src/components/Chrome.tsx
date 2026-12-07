import { AbsoluteFill, useCurrentFrame } from "remotion";
import { easeInOut, prog } from "../lib/motion";
import { scenes, type SceneId } from "../timeline";
import { PreviewTag } from "./Pill";

/** Chapter names shown top left. The opening, title and closing carry their own text. */
export const chapters: Partial<Record<SceneId, string>> = {
  lifecycle: "The lifecycle",
  plan: "Plan and collaborate",
  design: "Design before code",
  build: "Build and verify",
  surfaces: "Surfaces and identity",
  mcp: "ForgeMCP",
  deploy: "ForgeDeploy",
  sensor: "ForgeSensor",
  shield: "ForgeShield",
  forensics: "ForgeForensics",
  governance: "Governance",
};

/** What the top-right label says in a chapter, where "Concept preview" alone is not enough. */
export const previewLabels: Partial<Record<SceneId, string>> = {
  plan: "Concept preview · planned capability",
  mcp: "Concept preview · synthetic tool call",
  deploy: "Concept preview · no live infrastructure",
  sensor: "Concept preview · synthetic telemetry",
  shield: "Concept preview · synthetic findings",
  forensics: "Concept preview · synthetic case",
};

const numbered = scenes.filter((s) => chapters[s.id]);

/**
 * Persistent film chrome. The top-right label is the film's honesty statement: everything shown
 * is a concept preview of a platform in development (website rule FR-WEB-007).
 */
export function Chrome() {
  const frame = useCurrentFrame();
  const first = numbered[0]!.startFrame;
  const last = numbered[numbered.length - 1]!;
  const visible =
    prog(frame, first - 6, 18) *
    (1 - prog(frame, last.startFrame + last.durationFrames - 6, 14, easeInOut));
  return (
    <AbsoluteFill style={{ pointerEvents: "none", opacity: visible }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          height: 150,
          background:
            "linear-gradient(to bottom, rgb(8 9 11 / 0.94), rgb(8 9 11 / 0.7) 55%, rgb(8 9 11 / 0))",
        }}
      />
      {numbered.map((s, i) => {
        const pin = prog(frame, s.startFrame - 4, 16);
        const pout = prog(frame, s.startFrame + s.durationFrames - 8, 12, easeInOut);
        const o = pin * (1 - pout);
        if (o <= 0) return null;
        return (
          <div
            key={s.id}
            style={{
              position: "absolute",
              left: 80,
              top: 58,
              display: "flex",
              alignItems: "center",
              gap: 16,
              opacity: o,
              transform: `translateY(${(1 - pin) * 10}px)`,
              fontFamily: "var(--font-mono)",
              fontSize: 19,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}
          >
            <span style={{ color: "var(--af-color-accent-strong)" }}>
              {String(i + 1).padStart(2, "0")}
            </span>
            <span style={{ width: 36, height: 1, background: "var(--af-color-border-strong)" }} />
            <span style={{ color: "var(--af-color-text-muted)" }}>{chapters[s.id]}</span>
          </div>
        );
      })}
      <div
        style={{
          position: "absolute",
          right: 80,
          top: 52,
          display: "flex",
          alignItems: "center",
          gap: 14,
        }}
      >
        <span
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 16,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "var(--af-color-text-subtle)",
          }}
        >
          Platform in development
        </span>
        <PreviewTag>
          {previewLabels[
            (
              numbered.find(
                (s) => frame >= s.startFrame - 4 && frame < s.startFrame + s.durationFrames - 4,
              ) ?? numbered[0]!
            ).id
          ] ?? "Concept preview"}
        </PreviewTag>
      </div>
    </AbsoluteFill>
  );
}
