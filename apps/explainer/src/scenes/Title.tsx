import { AbsoluteFill, useCurrentFrame } from "remotion";
import { MaskWords } from "../components/Kinetic";
import { Bokeh, Dust, Flare, Glow } from "../components/Light";
import { Mark } from "../components/Mark";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, easeOut, lerp, map, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/** The accent node lands on the score's impact. */
const LAND = 30;

/**
 * Title: the point of light the opening collapsed into opens up as the AgentForge mark, the
 * wordmark resolves on "This is AgentForge", and the maker is named.
 */
export function Title({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const bloom = 1 - prog(frame, 0, 26, easeOut);
  const draw = prog(frame, 2, 26, easeInOut);
  const fill = prog(frame, 18, 16);
  const node = rise(frame, LAND - 7, 210, 13);
  const pulse = prog(frame, LAND, 36);
  const lift = prog(frame, 34, 30, easeOut);
  const wordAt = cue("title", "title-1") - 4;
  const wordIn = prog(frame, wordAt, 26);
  const shine = map(frame, [wordAt + 20, wordAt + 70], [-40, 140]);
  const lineAt = cue("title", "title-2") - 2;
  const byAt = cue("title", "title-2", "developed") - 4;
  const by = prog(frame, byAt, 26);
  const drift = sway(frame, 1.4, 3);
  const markSize = lerp(250, 150, lift);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage
        cam={{
          z: lerp(-140, 150, prog(frame, 0, duration + 20, easeOut)),
          x: drift.x * 1.6,
          y: drift.y * 1.4,
          rx: drift.rx,
          ry: drift.ry * 1.6,
        }}
      >
        <Bokeh
          frame={frame}
          seed="title"
          z={-2200}
          w={6400}
          h={3200}
          count={30}
          opacity={prog(frame, 8, 40) * 0.9}
        />
        <Glow
          z={-900}
          w={2800}
          h={1700}
          color="rgb(143 128 255 / 0.3)"
          opacity={prog(frame, 0, 30)}
        />
        <Dust frame={frame} seed="title" count={54} spread={[3400, 1900, 2200]} zOffset={-300} />

        {/* Mark. */}
        <Plane y={lerp(0, -150, lift)} z={60} w={markSize} h={markSize}>
          <Mark size={markSize} draw={draw} fill={fill} node={node} glow={1 - pulse} />
        </Plane>

        {/* Wordmark. */}
        <Plane y={36} z={0} w={1500} h={190} opacity={wordIn}>
          <div style={{ textAlign: "center" }}>
            <span
              style={{
                display: "inline-block",
                fontSize: 136,
                fontWeight: 590,
                lineHeight: 1.1,
                letterSpacing: `${lerp(0.14, -0.035, prog(frame, wordAt, 34))}em`,
                filter: wordIn < 1 ? `blur(${(1 - wordIn) * 14}px)` : undefined,
                color: "var(--af-color-text)",
              }}
            >
              {/* The shine is a per-letter colour, not a text-clipped gradient: inside a 3D plane
                  the renderer drops the clip and paints the gradient as a solid box. */}
              {[..."AgentForge"].map((ch, i, all) => {
                const at = ((i + 0.5) / all.length) * 100;
                const glint = Math.max(0, 1 - Math.abs(at - shine) / 14);
                return (
                  <span
                    key={i}
                    style={{
                      color: `color-mix(in srgb, #ffffff ${Math.round(glint * 100)}%, var(--af-color-text))`,
                    }}
                  >
                    {ch}
                  </span>
                );
              })}
            </span>
          </div>
        </Plane>

        {/* What it is. */}
        <Plane y={176} z={-40} w={1500} h={70}>
          <div style={{ textAlign: "center" }}>
            <MaskWords
              text="One intelligent engineering platform"
              at={lineAt}
              stagger={3}
              accent={["intelligent"]}
              style={{
                fontSize: 48,
                fontWeight: 500,
                letterSpacing: "-0.022em",
                color: "var(--af-color-text-muted)",
              }}
            />
          </div>
        </Plane>

        {/* Who makes it. */}
        <Plane y={290} z={-80} w={1400} h={60} opacity={by}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 26,
              transform: `translateY(${(1 - by) * 16}px)`,
            }}
          >
            <span
              style={{
                width: lerp(0, 150, by),
                height: 1,
                background: "linear-gradient(90deg, transparent, var(--af-color-border-strong))",
              }}
            />
            <span
              style={{
                fontSize: 34,
                fontWeight: 520,
                letterSpacing: "0.02em",
                color: "var(--af-color-text)",
                whiteSpace: "nowrap",
              }}
            >
              <span style={{ color: "var(--af-color-text-subtle)", fontWeight: 450 }}>
                Developed by{" "}
              </span>
              J-Wise Tech Solutions
            </span>
            <span
              style={{
                width: lerp(0, 150, by),
                height: 1,
                background: "linear-gradient(270deg, transparent, var(--af-color-border-strong))",
              }}
            />
          </div>
        </Plane>
      </Stage>

      {/* The light the opening ended on, opening up; then the landing streak through the node. */}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(circle at 50% 50%, rgb(214 208 255 / 0.95), rgb(143 128 255 / 0.5) 22%, transparent 58%)",
          opacity: bloom,
          transform: `scale(${lerp(2.2, 1, bloom)})`,
        }}
      />
      <Flare x={960} y={540} w={lerp(2600, 900, prog(frame, 0, 24))} h={9} opacity={bloom} />
      <Flare
        x={960}
        y={lerp(540, 390, lift) + markSize * 0.155}
        w={lerp(300, 1700, pulse)}
        h={4}
        opacity={frame >= LAND ? (1 - pulse) * 0.95 : 0}
      />

      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 92,
          textAlign: "center",
          fontFamily: "var(--font-mono)",
          fontSize: 18,
          letterSpacing: "0.12em",
          textTransform: "uppercase",
          color: "var(--af-color-text-subtle)",
          opacity: prog(frame, lineAt + 26, 22),
        }}
      >
        Product film · Concept previews · Platform in development
      </div>
    </SceneShell>
  );
}
