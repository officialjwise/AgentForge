/** The four surfaces as windows, carried over from film V1 (same content as the website demos). */
import { Check, Files, GitBranch, Search } from "lucide-react";
import type { ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Mark } from "@/components/brand/Logo";
import { WebScreen } from "@/components/demos/DeviceShowcase";
import { IdeMock } from "../components/IdeMock";
import { Pill } from "../components/Pill";
import { SceneShell } from "../components/SceneShell";
import { Window } from "../components/Window";
import { highlightLine } from "@/components/demos/highlight";
import { RESERVE_CODE } from "@/components/demos/forge-ide/script";
import { easeInOut, enter, lerp, prog, rise, typed } from "../lib/motion";
import { cue } from "../timeline";

/** Same transcript as the website's CLI demo (apps/website/src/components/demos/CliDemo.tsx). */
const CLI: Array<{ cmd?: string; out?: string; tone?: string }> = [
  { cmd: 'forge plan "Add stock reservations with a TTL" --repo acme/inventory' },
  { out: "plan  run_8d41  6 steps  mode=plan  budget=$4.00", tone: "var(--af-color-text-muted)" },
  { out: "  1 read SRS-INV-001 and ADR-0004", tone: "var(--af-color-text-muted)" },
  { out: "  2 add expires_at migration and expiry worker", tone: "var(--af-color-text-muted)" },
  { out: "  3 run tests in sandbox (egress denied)", tone: "var(--af-color-text-muted)" },
  { cmd: "forge run run_8d41 --approve-each --output json | jq .status" },
  {
    out: '"awaiting_approval"  step 4: github.create_pull_request',
    tone: "var(--af-color-warning)",
  },
];

export const CELL_W = 860;
export const CELL_H = 330;

export function Scaled({ scale, children }: { scale: number; children: ReactNode }) {
  return (
    <div
      style={{
        transform: `scale(${scale})`,
        transformOrigin: "top left",
        position: "absolute",
        left: 0,
        top: 0,
      }}
    >
      {children}
    </div>
  );
}

export function VsCode({ frame, at }: { frame: number; at: number }) {
  const step = Math.floor(Math.max(0, frame - at) / 8);
  return (
    <Window
      title="reserve.ts — inventory-service — VS Code"
      style={{ width: 1290, height: 540, borderRadius: 0, border: "none" }}
      bodyStyle={{ display: "flex" }}
    >
      <div
        style={{
          width: 58,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 24,
          paddingTop: 18,
          borderRight: "1px solid var(--af-color-border)",
          color: "var(--af-color-text-subtle)",
          background: "var(--af-color-surface-1)",
        }}
      >
        <Files size={22} />
        <Search size={22} />
        <GitBranch size={22} />
        <span
          style={{
            padding: 6,
            borderRadius: 8,
            background: "var(--af-color-accent-soft)",
            color: "var(--af-color-text)",
          }}
        >
          <Mark className="size-[24px]" />
        </span>
      </div>
      <div
        style={{
          width: 470,
          padding: "16px 20px",
          fontSize: 17,
          display: "grid",
          alignContent: "start",
          gap: 14,
          borderRight: "1px solid var(--af-color-border)",
          background: "var(--af-color-surface-1)",
        }}
      >
        <p
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 14,
            letterSpacing: "0.08em",
            color: "var(--af-color-text-subtle)",
          }}
        >
          AGENTFORGE
        </p>
        <div className="panel" style={{ padding: 14, borderRadius: 12 }}>
          <p
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 13,
              color: "var(--af-color-text-subtle)",
            }}
          >
            TASK · run_8d41
          </p>
          <p style={{ marginTop: 4, fontWeight: 560 }}>Add stock reservations with a TTL</p>
        </div>
        {["Read SRS-INV-001 §4.2", "Add reserveStock with a TTL", "Write expiry tests"].map(
          (t, i) => (
            <div
              key={t}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
                opacity: step > i ? 1 : 0.35,
              }}
            >
              <Check
                size={18}
                color={step > i ? "var(--af-color-success)" : "var(--af-color-text-subtle)"}
              />
              <span style={{ color: "var(--af-color-text-muted)" }}>{t}</span>
            </div>
          ),
        )}
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            border: "1px solid rgb(242 192 99 / 0.35)",
            background: "var(--af-color-warning-soft)",
          }}
        >
          <p
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 13,
              color: "var(--af-color-warning)",
            }}
          >
            APPROVAL REQUESTED
          </p>
          <p style={{ marginTop: 4 }}>Push feat/reservations</p>
        </div>
      </div>
      <div
        style={{
          flex: 1,
          padding: "16px 0",
          fontFamily: "var(--font-mono)",
          fontSize: 17,
          lineHeight: "27px",
          background: "var(--af-color-bg-raised)",
        }}
      >
        {RESERVE_CODE.slice(5, 18).map((l, i) => (
          <div key={i} style={{ display: "flex", whiteSpace: "pre" }}>
            <span
              style={{
                width: 52,
                textAlign: "right",
                paddingRight: 16,
                color: "var(--af-color-text-subtle)",
                opacity: 0.6,
              }}
            >
              {i + 6}
            </span>
            <span>{highlightLine(l)}</span>
          </div>
        ))}
      </div>
    </Window>
  );
}

export function Terminal({ frame, at }: { frame: number; at: number }) {
  let clock = at;
  const rows: ReactNode[] = [];
  for (const [i, line] of CLI.entries()) {
    if (frame < clock) break;
    if (line.cmd) {
      const text = typed(line.cmd, frame, clock, 80);
      rows.push(
        <div key={i} style={{ whiteSpace: "pre" }}>
          <span style={{ color: "var(--af-color-accent-strong)" }}>$ </span>
          {text}
        </div>,
      );
      clock += Math.ceil((line.cmd.length / 80) * 30) + 4;
    } else {
      rows.push(
        <div key={i} style={{ whiteSpace: "pre", color: line.tone }}>
          {line.out}
        </div>,
      );
      clock += 3;
    }
  }
  return (
    <Window
      title="zsh — forge"
      style={{ width: CELL_W, height: CELL_H, borderRadius: 0, border: "none" }}
      bodyStyle={{
        padding: "14px 24px",
        fontFamily: "var(--font-mono)",
        fontSize: 16.5,
        lineHeight: "27px",
        background: "var(--af-color-bg)",
      }}
    >
      {rows}
    </Window>
  );
}

export function Browser({ step }: { step: number }) {
  const zoom = 1.3;
  return (
    <Window
      title={
        <span
          style={{
            display: "inline-block",
            padding: "4px 18px",
            borderRadius: 8,
            background: "var(--af-color-bg)",
            border: "1px solid var(--af-color-border)",
          }}
        >
          Forge Web · acme · Runs
        </span>
      }
      style={{ width: CELL_W, height: CELL_H, borderRadius: 0, border: "none" }}
    >
      <div
        className="device-screen"
        style={{
          position: "absolute",
          inset: 0,
          width: CELL_W / zoom,
          height: 420 / zoom,
          transform: `scale(${zoom})`,
          transformOrigin: "top left",
        }}
      >
        <WebScreen step={step} />
      </div>
    </Window>
  );
}
