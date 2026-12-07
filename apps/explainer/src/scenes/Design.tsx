import { Check, LockKeyhole, LockKeyholeOpen, Network, PanelsTopLeft, PenTool } from "lucide-react";
import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { ArchitectView, RefineView, WireframeView } from "@/components/demos/design-studio/views";
import type { PersonId } from "@/content/story";
import { MaskWords } from "../components/Kinetic";
import { Bokeh, Dust, Floor, Glow } from "../components/Light";
import { Panel } from "../components/Mini";
import { Avatar, Comment, Cursor } from "../components/People";
import { SceneShell } from "../components/SceneShell";
import { Group, Plane, Stage, camPath, sway } from "../components/Stage";
import type { SceneProps } from "../Explainer";
import { easeInOut, lerp, map, prog, rise } from "../lib/motion";
import { cue } from "../timeline";

/**
 * Design before code: three artboards in a studio (the website's own design-studio views), each
 * reviewed and approved by a named person as the camera passes, then the gate to code opens.
 */
const CANVAS_W = 960;
const CANVAS_H = 470;
const ZOOM = 1.25;
const BOARD_W = CANVAS_W * ZOOM;
const BOARD_H = CANVAS_H * ZOOM + 62;
const GAP = 1290;

interface Board {
  title: string;
  icon: ReactNode;
  approver: PersonId;
  x: number;
  z: number;
  ry: number;
}

const BOARDS: Board[] = [
  {
    title: "Architecture",
    icon: <Network size={24} />,
    approver: "lena",
    x: -GAP,
    z: -260,
    ry: 22,
  },
  { title: "Wireframes", icon: <PanelsTopLeft size={24} />, approver: "ama", x: 0, z: 0, ry: 0 },
  { title: "Interface", icon: <PenTool size={24} />, approver: "dana", x: GAP, z: -260, ry: -22 },
];

export function Design({ duration, enter, exit }: SceneProps) {
  const frame = useCurrentFrame();
  const c = (phrase: string) => cue("design", "design-2", phrase);
  const at = [c("the architecture") - 8, c("the wireframes") - 8, c("the interface") - 8];
  const wideAt = c("nothing is built") - 6;
  const openAt = c("approved") - 2;
  const approve = [at[1]! - 6, at[2]! - 6, wideAt - 6];

  const cam = camPath(frame, [
    { f: 0, x: 0, y: 60, z: -1820, rx: 7, ry: 0 },
    { f: cue("design", "design-2") - 8, x: 0, y: 60, z: -1700, rx: 6, ry: 0 },
    { f: at[0]! + 4, x: -GAP + 60, y: -10, z: -120, rx: 2, ry: 16 },
    { f: at[1]! - 10, x: -GAP + 120, y: -10, z: -80, rx: 2, ry: 14 },
    { f: at[1]! + 12, x: 0, y: -10, z: 150, rx: 2, ry: 0 },
    { f: at[2]! - 10, x: 60, y: -10, z: 170, rx: 2, ry: -2 },
    { f: at[2]! + 12, x: GAP - 60, y: -10, z: -100, rx: 2, ry: -16 },
    { f: wideAt, x: GAP - 120, y: -10, z: -80, rx: 2, ry: -14 },
    { f: wideAt + 34, x: 0, y: 190, z: -1720, rx: 8, ry: 0 },
    { f: duration + 18, x: 0, y: 190, z: -1600, rx: 8, ry: 3 },
  ]);
  const drift = sway(frame, 0.8, 7);
  const p = [
    prog(frame, at[0]! - 44, 70, easeInOut),
    prog(frame, at[1]! - 40, 60, easeInOut),
    prog(frame, at[2]! - 36, 56, easeInOut),
  ];
  const unlocked = prog(frame, openAt, 12);

  return (
    <SceneShell duration={duration} enter={enter} exit={exit}>
      <Stage cam={{ ...cam, x: cam.x + drift.x, y: cam.y + drift.y, ry: cam.ry + drift.ry }}>
        <Bokeh
          frame={frame}
          seed="design"
          z={-3600}
          y={-300}
          w={9000}
          h={3000}
          count={30}
          opacity={0.7}
        />
        <Glow z={-1100} w={4600} h={2400} color="rgb(143 128 255 / 0.2)" />
        <Floor y={560} z={-400} w={7000} d={4600} color="rgb(143 128 255 / 0.16)" />

        {BOARDS.map((b, i) => {
          const stamp = rise(frame, approve[i]!, 200, 15);
          const lit = Math.min(1, stamp) * 0.7;
          return (
            <Group key={b.title} x={b.x} z={b.z} ry={b.ry}>
              <Plane w={BOARD_W} h={BOARD_H}>
                <Panel
                  title={b.title}
                  icon={
                    <span style={{ color: "var(--af-color-accent-strong)", display: "flex" }}>
                      {b.icon}
                    </span>
                  }
                  right={
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 17,
                        color: "var(--af-color-text-subtle)",
                      }}
                    >
                      {["ADR-0004", "Wireframes v3", "Design v2"][i]} · in review
                    </span>
                  }
                  tone="rgb(95 212 155)"
                  lit={lit}
                  pad={0}
                  titleSize={25}
                >
                  <div
                    className="@container"
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      width: CANVAS_W,
                      height: CANVAS_H,
                      padding: 24,
                      transform: `scale(${ZOOM})`,
                      transformOrigin: "top left",
                      background: "var(--af-color-bg-raised)",
                      backgroundImage:
                        "radial-gradient(circle at 1px 1px, var(--af-color-border) 1px, transparent 0)",
                      backgroundSize: "22px 22px",
                    }}
                  >
                    {i === 0 ? <ArchitectView p={lerp(0.1, 1, p[0]!)} /> : null}
                    {i === 1 ? <WireframeView p={lerp(0.1, 1, p[1]!)} /> : null}
                    {i === 2 ? (
                      <RefineView
                        p={lerp(0.1, 1, p[2]!)}
                        split={map(frame, [at[2]! - 10, at[2]! + 36], [10, 64])}
                      />
                    ) : null}
                  </div>
                </Panel>
              </Plane>

              {/* The approval, stamped in front of the board. */}
              <Plane
                x={BOARD_W / 2 - 200}
                y={-BOARD_H / 2 + 6}
                z={90}
                w={400}
                h={84}
                s={stamp}
                opacity={Math.min(1, stamp * 1.4)}
              >
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 14,
                    padding: "0 18px",
                    borderRadius: 18,
                    background: "rgb(14 30 24 / 0.97)",
                    border: "1.5px solid rgb(95 212 155 / 0.7)",
                    boxShadow:
                      "0 26px 50px -18px rgb(0 0 0 / 0.9), 0 0 60px -12px rgb(95 212 155 / 0.8)",
                  }}
                >
                  <Avatar person={b.approver} size={48} />
                  <span style={{ fontSize: 21, lineHeight: 1.2 }}>
                    <b
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 7,
                        fontWeight: 620,
                        color: "var(--af-color-success)",
                      }}
                    >
                      <Check size={21} /> Approved
                    </b>
                    <span style={{ color: "var(--af-color-text-muted)", fontSize: 18 }}>
                      {
                        [
                          "Lena Fischer · Architect",
                          "Ama Serwaa · Designer",
                          "Dana Okafor · Product owner",
                        ][i]
                      }
                    </span>
                  </span>
                </div>
              </Plane>
            </Group>
          );
        })}

        {/* Review in progress: a comment and a cursor on the first two boards. */}
        <Group x={BOARDS[0]!.x} z={BOARDS[0]!.z} ry={BOARDS[0]!.ry}>
          <Plane
            x={-250}
            y={150}
            z={120}
            w={430}
            h={120}
            s={rise(frame, at[0]! - 4, 190, 16)}
            opacity={
              Math.min(1, rise(frame, at[0]! - 4, 190, 16)) *
              (1 - prog(frame, approve[0]! + 20, 12))
            }
          >
            <Comment person="lena" width={430} size={20}>
              Expiry should run on a queue, not in the request.
            </Comment>
          </Plane>
          <Plane x={0} y={0} z={60} w={BOARD_W} h={BOARD_H}>
            <Cursor
              x={lerp(700, 560, prog(frame, at[0]! - 20, 40, easeInOut))}
              y={lerp(520, 330, prog(frame, at[0]! - 20, 40, easeInOut))}
              person="lena"
              size={38}
              opacity={prog(frame, at[0]! - 30, 12)}
            />
          </Plane>
        </Group>
        <Group x={BOARDS[1]!.x} z={BOARDS[1]!.z}>
          <Plane
            x={330}
            y={170}
            z={130}
            w={410}
            h={120}
            s={rise(frame, at[1]! + 2, 190, 16)}
            opacity={
              Math.min(1, rise(frame, at[1]! + 2, 190, 16)) *
              (1 - prog(frame, approve[1]! + 20, 12))
            }
          >
            <Comment person="ama" width={410} size={20}>
              Add an empty state for no stock.
            </Comment>
          </Plane>
          <Plane x={0} y={0} z={60} w={BOARD_W} h={BOARD_H}>
            <Cursor
              x={lerp(380, 620, prog(frame, at[1]! - 10, 40, easeInOut))}
              y={lerp(560, 380, prog(frame, at[1]! - 10, 40, easeInOut))}
              person="ama"
              size={38}
              opacity={prog(frame, at[1]! - 16, 12)}
            />
          </Plane>
        </Group>

        {/* The gate to implementation. */}
        <Plane
          y={BOARD_H / 2 + 170}
          z={520}
          w={1560}
          h={150}
          opacity={prog(frame, wideAt + 10, 20)}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 20,
              borderRadius: 30,
              background: "rgb(16 17 23 / 0.96)",
              border: `2px solid ${unlocked > 0.5 ? "rgb(95 212 155 / 0.7)" : "var(--af-color-border-strong)"}`,
              boxShadow: `0 40px 80px -30px rgb(0 0 0 / 0.9), 0 0 ${unlocked * 110}px -14px rgb(95 212 155 / 0.8)`,
            }}
          >
            {["Requirements", "Architecture", "Wireframes", "Interface"].map((g, i) => {
              const ok = rise(frame, wideAt + 16 + i * 5, 200, 15);
              return (
                <span
                  key={g}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    fontSize: 34,
                    fontWeight: 560,
                    letterSpacing: "-0.02em",
                  }}
                >
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 44,
                      height: 44,
                      borderRadius: 44,
                      background: "var(--af-color-success-soft)",
                      border: "2px solid var(--af-color-success)",
                      color: "var(--af-color-success)",
                      transform: `scale(${ok})`,
                    }}
                  >
                    <Check size={26} />
                  </span>
                  {g}
                  <span
                    style={{ width: 44, height: 2, background: "var(--af-color-border-strong)" }}
                  />
                </span>
              );
            })}
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "12px 24px",
                borderRadius: 18,
                fontSize: 36,
                fontWeight: 640,
                letterSpacing: "-0.02em",
                color: unlocked > 0.5 ? "var(--af-color-success)" : "var(--af-color-text-subtle)",
                background:
                  unlocked > 0.5 ? "var(--af-color-success-soft)" : "var(--af-color-surface-2)",
                border: `2px solid ${unlocked > 0.5 ? "var(--af-color-success)" : "var(--af-color-border-strong)"}`,
                transform: `scale(${1 + Math.sin(unlocked * Math.PI) * 0.12})`,
              }}
            >
              {unlocked > 0.5 ? <LockKeyholeOpen size={34} /> : <LockKeyhole size={34} />} Code
            </span>
          </div>
        </Plane>

        <Dust frame={frame} seed="design" count={36} spread={[4200, 1700, 2400]} zOffset={-200} />
      </Stage>

      <div style={{ position: "absolute", left: 0, right: 0, top: 820, textAlign: "center" }}>
        <MaskWords
          text="Design comes before code."
          at={cue("design", "design-1") - 4}
          out={cue("design", "design-2") - 6}
          stagger={3}
          gradient
          accent={["before"]}
          style={{ fontSize: 84, fontWeight: 620, letterSpacing: "-0.04em" }}
        />
      </div>
    </SceneShell>
  );
}
