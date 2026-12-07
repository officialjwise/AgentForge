import { AbsoluteFill, useCurrentFrame } from "remotion";
import { MaskWords } from "../components/Kinetic";
import { Bokeh, Flare, Glow } from "../components/Light";
import { Mark } from "../components/Mark";
import { PreviewTag } from "../components/Pill";
import { AgentDot, Avatar } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Plane, Stage, camPath, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeIn, easeInOut, lerp, prog, rise } from "../lib/motion";
import { cue } from "../timeline";
import type { PersonId } from "@/content/story";

/**
 * Closing. The whole ecosystem, all twenty modules by name with the people and agents, orbits
 * the centre as the lifecycle wheel did; at the impact it collapses into the mark and the
 * wordmark resolves, followed by the three closing lines, the maker and the honest status.
 */
const MODULES = [
  "Forge IDE",
  "Forge Extension",
  "Forge CLI",
  "Forge Web",
  "ForgeCore",
  "ForgeHarness",
  "ForgeMemory",
  "ForgeIndex",
  "ForgeRuntime",
  "ForgeTerminal",
  "ForgeBrowser",
  "ForgeTest",
  "ForgeArtifacts",
  "ForgeMCP",
  "ForgeDeploy",
  "ForgeIdentity",
  "ForgeShield",
  "ForgeSensor",
  "ForgeForensics",
  "ForgeObserve",
];
const PEOPLE: PersonId[] = ["dana", "kofi", "ama", "lena", "marco", "priya", "sam"];

export function Closing({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (line: number, phrase?: string, off = 0) =>
    cue("closing", `closing-${line}`, phrase, off);
  const IMPACT = c(3, undefined, -3);
  const wordAt = IMPACT + 6;
  const lineAt = c(3, "One intelligent", -4);
  const tagAt = c(3, "understanding software", 18);
  const byAt = c(4, undefined, -4);
  const nowAt = c(4, "In development now", -4);

  const collapse = prog(frame, IMPACT - 26, 26, easeIn);
  const cam = camPath(frame, [
    { f: 0, x: 0, y: 140, z: -1400, rx: 11, ry: -10 },
    { f: IMPACT - 26, x: 0, y: 60, z: -900, rx: 8, ry: 8 },
    { f: IMPACT, x: 0, y: 0, z: -300, rx: 0, ry: 0 },
    { f: duration, x: 0, y: 0, z: -220, rx: 0, ry: 0 },
  ]);
  const drift = sway(frame, frame < IMPACT ? 0.8 : 0.35, 89);
  const spin = frame * 0.32;
  const hit = prog(frame, IMPACT, 30);
  const flash = frame >= IMPACT ? 1 - prog(frame, IMPACT, 22) : 0;
  const markIn = rise(frame, IMPACT - 2, 150, 14);
  const lift = prog(frame, lineAt - 10, 30, easeInOut);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh frame={frame} seed="closing" z={-3600} w={9000} h={4000} count={36} opacity={0.7} />
        <Glow z={-900} w={4200} h={2600} color="rgb(143 128 255 / 0.26)" />

        {/* The ecosystem in orbit: modules on the outer ring, people and agents within. */}
        {MODULES.map((m, i) => {
          const a = ((i / MODULES.length) * 360 + spin) * (Math.PI / 180);
          const r = lerp(940, 0, collapse);
          const x = Math.cos(a) * r;
          const z = Math.sin(a) * r * 0.75;
          const y = Math.sin(a * 2 + 1) * 40 * (1 - collapse);
          const p = rise(frame, 4 + i * 2.5, 160, 20);
          const front = (z + 800) / 1600;
          return (
            <Plane
              key={m}
              x={x}
              y={y}
              z={z}
              rx={-cam.rx}
              w={380}
              h={72}
              s={lerp(0.8, 1, Math.min(1, p)) * (1 - collapse * 0.6)}
              opacity={Math.min(1, p * 1.4) * lerp(0.45, 1, front) * (1 - collapse)}
            >
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 999,
                  fontSize: 30,
                  fontWeight: 600,
                  letterSpacing: "-0.01em",
                  background: "rgb(20 20 28 / 0.94)",
                  border: "1.5px solid var(--af-color-accent-line)",
                  boxShadow: "0 0 34px -10px rgb(143 128 255 / 0.8)",
                }}
              >
                {m}
              </div>
            </Plane>
          );
        })}
        {[...PEOPLE, "a1", "a2", "a3", "a4", "a5"].map((who, i) => {
          const a = ((i / 12) * 360 - spin * 1.4 + 15) * (Math.PI / 180);
          const r = lerp(620, 0, collapse);
          const p = rise(frame, 30 + i * 3, 160, 20);
          return (
            <Plane
              key={who}
              x={Math.cos(a) * r}
              y={Math.sin(a * 3) * 30 - 10}
              z={Math.sin(a) * r * 0.75}
              rx={-cam.rx}
              w={80}
              h={80}
              opacity={Math.min(1, p * 1.4) * (1 - collapse)}
            >
              {who.startsWith("a") && who.length === 2 ? (
                <AgentDot size={74} />
              ) : (
                <Avatar person={who as PersonId} size={74} />
              )}
            </Plane>
          );
        })}

        {/* The point everything gathers toward, before it opens into the mark. */}
        <Plane
          w={260}
          h={260}
          s={lerp(0.6, 1.6, collapse)}
          opacity={prog(frame, 20, 40) * (frame < IMPACT ? 1 : 0)}
          style={{
            borderRadius: "50%",
            background:
              "radial-gradient(circle, #fff 0%, rgb(190 180 255 / 0.9) 12%, rgb(143 128 255 / 0.35) 38%, transparent 70%)",
          }}
        />

        {/* The mark and wordmark. */}
        <Glow z={-60} w={1800} h={1100} color="rgb(143 128 255 / 0.4)" opacity={hit} />
        <Plane
          y={lerp(-60, -200, lift)}
          z={40}
          w={220}
          h={220}
          s={lerp(0.4, 1, Math.min(1.05, markIn))}
          opacity={frame < IMPACT - 2 ? 0 : Math.min(1, markIn * 1.5)}
        >
          <Mark size={220} glow={flash} />
        </Plane>
        <Plane y={lerp(150, 0, lift)} z={0} w={1600} h={180} opacity={prog(frame, wordAt, 20)}>
          <div style={{ textAlign: "center" }}>
            <span
              style={{
                display: "inline-block",
                fontSize: 140,
                fontWeight: 600,
                lineHeight: 1.1,
                letterSpacing: `${lerp(0.12, -0.035, prog(frame, wordAt, 34))}em`,
              }}
            >
              AgentForge
            </span>
          </div>
        </Plane>
      </Stage>

      <AbsoluteFill
        style={{
          background:
            "radial-gradient(circle at 50% 50%, rgb(214 208 255 / 0.9), rgb(143 128 255 / 0.4) 24%, transparent 60%)",
          opacity: flash * 0.9,
        }}
      />
      <Flare x={960} y={480} w={lerp(400, 2400, hit)} h={7} opacity={flash} />

      {/* Before the impact: the two framing lines. */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 880, textAlign: "center" }}>
        <MaskWords
          text="From the first idea to the final deployment."
          at={c(1, undefined, -2)}
          out={c(2, undefined, -8)}
          stagger={2.4}
          gradient
          style={{ fontSize: 60, fontWeight: 600, letterSpacing: "-0.035em" }}
        />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 880, textAlign: "center" }}>
        <MaskWords
          text="From everyday engineering to the moments that demand answers."
          at={c(2, undefined, -2)}
          out={IMPACT - 18}
          stagger={2.2}
          gradient
          accent={["answers."]}
          style={{ fontSize: 60, fontWeight: 600, letterSpacing: "-0.035em" }}
        />
      </div>

      {/* After: what it is, the promise, the maker and the honest status. */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 612, textAlign: "center" }}>
        <MaskWords
          text="One intelligent platform for building, securing, operating and understanding software."
          at={lineAt}
          stagger={1.6}
          accent={["intelligent"]}
          style={{
            fontSize: 38,
            fontWeight: 500,
            letterSpacing: "-0.02em",
            color: "var(--af-color-text-muted)",
          }}
        />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 690, textAlign: "center" }}>
        <MaskWords
          text="Build intelligently. Deliver securely. Investigate confidently."
          at={tagAt}
          stagger={3.2}
          gradient
          accent={["intelligently.", "securely.", "confidently."]}
          style={{ fontSize: 54, fontWeight: 620, letterSpacing: "-0.035em" }}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 800,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: 24,
          opacity: prog(frame, byAt, 18),
          transform: `translateY(${(1 - prog(frame, byAt, 18)) * 14}px)`,
        }}
      >
        <span style={{ fontSize: 32, fontWeight: 520 }}>
          <span style={{ color: "var(--af-color-text-subtle)", fontWeight: 450 }}>
            Developed by{" "}
          </span>
          J-Wise Tech Solutions.
        </span>
        <span style={{ opacity: prog(frame, nowAt, 14) }}>
          <PreviewTag size={22}>In development now</PreviewTag>
        </span>
      </div>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 70,
          textAlign: "center",
          fontFamily: "var(--font-mono)",
          fontSize: 17,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: "var(--af-color-text-subtle)",
          opacity: prog(frame, nowAt + 30, 20),
        }}
      >
        Explore the product · See the roadmap · Concept previews and illustrative data throughout
      </div>
    </SceneShell>
  );
}
