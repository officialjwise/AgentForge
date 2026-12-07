import {
  Check,
  CircleDashed,
  FileCode2,
  FileText,
  Files,
  FlaskConical,
  GitBranch,
  LoaderCircle,
  Search,
  ShieldCheck,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { AgentCore, agentStateLabel, type AgentState } from "@/components/agent/AgentCore";
import { highlightLine } from "@/components/demos/highlight";
import {
  BUG_LINE_INDEX,
  FIXED_LINE,
  PLAN,
  RESERVE_CODE,
  REVIEW_COMMENT_LINE,
} from "@/components/demos/forge-ide/script";
import { Pill } from "./Pill";
import { Window } from "./Window";

export type TermTone = "muted" | "fg" | "success" | "danger" | "warning" | "accent";

export interface TermLine {
  text: string;
  tone?: TermTone;
}

export interface IdeState {
  /** Characters of reserve.ts typed so far (Infinity = complete). */
  typed: number;
  /** "problem" marks the failing line, "diff" shows the fix as a diff, "fixed" shows it applied. */
  bug: "none" | "problem" | "diff" | "fixed";
  terminal: TermLine[];
  /** Plan steps: index of the running step; steps before it are done. -1 = not started. */
  planAt: number;
  agent: AgentState;
  /** Optional line highlighted with a reviewer comment. */
  review?: string;
  /** Editor scroll offset, in lines (fractional values scroll smoothly). */
  scroll?: number;
}

export const LINE_HEIGHT = 27;

/** Line index of the caret after `typed` characters of reserve.ts. */
export function caretLine(typed: number): number {
  let left = typed;
  for (let i = 0; i < RESERVE_CODE.length; i++) {
    left -= RESERVE_CODE[i]!.length + 1;
    if (left < 0) return i;
  }
  return RESERVE_CODE.length - 1;
}

const toneColor: Record<TermTone, string> = {
  muted: "var(--af-color-text-subtle)",
  fg: "var(--af-color-text)",
  success: "var(--af-color-success)",
  danger: "var(--af-color-danger)",
  warning: "var(--af-color-warning)",
  accent: "var(--af-color-accent-strong)",
};

const FILES: Array<{
  name: string;
  depth: number;
  icon: "dir" | "ts" | "md" | "test";
  fresh?: boolean;
}> = [
  { name: "docs", depth: 0, icon: "dir" },
  { name: "SRS-INV-001.md", depth: 1, icon: "md" },
  { name: "src", depth: 0, icon: "dir" },
  { name: "inventory", depth: 1, icon: "dir" },
  { name: "stock.ts", depth: 2, icon: "ts" },
  { name: "reservations", depth: 1, icon: "dir" },
  { name: "reserve.ts", depth: 2, icon: "ts", fresh: true },
  { name: "reserve.test.ts", depth: 2, icon: "test", fresh: true },
];

function codeLines(state: IdeState) {
  const lines: Array<{
    text: string;
    kind: "plain" | "add" | "remove";
    no: number;
    problem?: boolean;
    caret?: boolean;
  }> = [];
  let left = state.typed;
  for (let i = 0; i < RESERVE_CODE.length; i++) {
    const full = RESERVE_CODE[i]!;
    if (left <= 0 && state.typed !== Infinity) break;
    const shown = state.typed === Infinity ? full : full.slice(0, Math.max(0, left));
    const partial = state.typed !== Infinity && left <= full.length;
    left -= full.length + 1;
    if (i === BUG_LINE_INDEX && !partial) {
      if (state.bug === "diff") {
        lines.push({ text: full, kind: "remove", no: i + 1 });
        lines.push({ text: FIXED_LINE, kind: "add", no: i + 1 });
        continue;
      }
      if (state.bug === "fixed") {
        lines.push({ text: FIXED_LINE, kind: "plain", no: i + 1 });
        continue;
      }
      lines.push({ text: full, kind: "plain", no: i + 1, problem: state.bug === "problem" });
      continue;
    }
    lines.push({ text: shown, kind: "plain", no: i + 1, caret: partial });
    if (partial) break;
  }
  return lines;
}

/**
 * Forge IDE concept: explorer, editor, terminal and agent panel, rendered from the website's
 * synthetic IDE script (apps/website/src/components/demos/forge-ide/script.ts).
 */
export function IdeMock({
  state,
  width,
  height,
  style,
  overlay,
  title = "Forge IDE — inventory-service",
  label = "Illustrative demo",
}: {
  state: IdeState;
  width: number;
  height: number;
  style?: CSSProperties;
  overlay?: ReactNode;
  title?: string;
  label?: string;
}) {
  const lines = codeLines(state);
  const termHeight = Math.round(height * 0.3);
  return (
    <Window
      title={title}
      style={{ width, height, ...style }}
      right={
        <Pill tone="ember" size={13} style={{ borderRadius: 6 }}>
          {label}
        </Pill>
      }
      bodyStyle={{ display: "flex" }}
    >
      {/* Activity rail */}
      <div
        style={{
          width: 58,
          borderRight: "1px solid var(--af-color-border)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 22,
          paddingTop: 18,
          color: "var(--af-color-text-subtle)",
          background: "var(--af-color-surface-1)",
        }}
      >
        <Files size={22} color="var(--af-color-text)" />
        <Search size={22} />
        <GitBranch size={22} />
        <FlaskConical size={22} />
        <ShieldCheck size={22} />
      </div>
      {/* Explorer */}
      <div
        style={{
          width: 250,
          borderRight: "1px solid var(--af-color-border)",
          padding: "16px 12px",
          fontSize: 16,
          background: "var(--af-color-bg-raised)",
        }}
      >
        <p
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 13,
            letterSpacing: "0.06em",
            color: "var(--af-color-text-subtle)",
            marginBottom: 12,
          }}
        >
          EXPLORER
        </p>
        {FILES.map((f) => {
          const show = !f.fresh || state.typed > 0;
          const active = f.name === "reserve.ts";
          return (
            <div
              key={f.name}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "5px 8px",
                paddingLeft: 8 + f.depth * 16,
                borderRadius: 6,
                opacity: show ? 1 : 0,
                background: active && show ? "var(--af-color-surface-3)" : undefined,
                color: f.fresh ? "var(--af-color-success)" : "var(--af-color-text-muted)",
              }}
            >
              {f.icon === "dir" ? (
                <span style={{ width: 16, color: "var(--af-color-text-subtle)" }}>▾</span>
              ) : f.icon === "md" ? (
                <FileText size={16} />
              ) : (
                <FileCode2 size={16} />
              )}
              <span
                style={{
                  color: f.fresh
                    ? "var(--af-color-success)"
                    : f.icon === "dir"
                      ? "var(--af-color-text)"
                      : undefined,
                }}
              >
                {f.name}
              </span>
              {f.fresh ? (
                <span style={{ marginLeft: "auto", fontFamily: "var(--font-mono)", fontSize: 13 }}>
                  A
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {/* Editor and terminal */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <div
          style={{
            height: 44,
            display: "flex",
            alignItems: "flex-end",
            borderBottom: "1px solid var(--af-color-border)",
            background: "var(--af-color-surface-1)",
          }}
        >
          <span
            style={{
              padding: "10px 18px",
              fontSize: 15,
              color: "var(--af-color-text)",
              background: "var(--af-color-bg-raised)",
              borderRight: "1px solid var(--af-color-border)",
              borderTop: "2px solid var(--af-color-accent)",
              fontFamily: "var(--font-mono)",
            }}
          >
            reserve.ts
          </span>
          <span
            style={{
              padding: "10px 18px",
              fontSize: 15,
              color: "var(--af-color-text-subtle)",
              fontFamily: "var(--font-mono)",
            }}
          >
            stock.ts
          </span>
        </div>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
            padding: "14px 0",
            fontFamily: "var(--font-mono)",
            fontSize: 17,
            lineHeight: `${LINE_HEIGHT}px`,
            background: "var(--af-color-bg-raised)",
          }}
        >
          <div style={{ transform: `translateY(${-(state.scroll ?? 0) * LINE_HEIGHT}px)` }}>
            {lines.map((l, i) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  whiteSpace: "pre",
                  background:
                    l.kind === "add"
                      ? "var(--af-diff-add-bg)"
                      : l.kind === "remove"
                        ? "var(--af-diff-remove-bg)"
                        : l.problem
                          ? "rgb(244 123 123 / 0.07)"
                          : undefined,
                  boxShadow:
                    l.kind === "add"
                      ? "inset 3px 0 0 var(--af-diff-add-line)"
                      : l.kind === "remove"
                        ? "inset 3px 0 0 var(--af-diff-remove-line)"
                        : undefined,
                }}
              >
                <span
                  style={{
                    width: 58,
                    textAlign: "right",
                    paddingRight: 18,
                    color: "var(--af-color-text-subtle)",
                    opacity: 0.6,
                    flex: "none",
                  }}
                >
                  {l.kind === "add" ? "+" : l.kind === "remove" ? "−" : l.no}
                </span>
                <span
                  style={{
                    textDecoration: l.problem
                      ? "underline wavy var(--af-color-danger)"
                      : l.kind === "remove"
                        ? "line-through"
                        : undefined,
                    textUnderlineOffset: 6,
                    opacity: l.kind === "remove" ? 0.7 : 1,
                  }}
                >
                  {highlightLine(l.text)}
                </span>
                {l.caret ? (
                  <span
                    style={{
                      display: "inline-block",
                      width: 9,
                      height: 22,
                      marginTop: 3,
                      background: "var(--af-color-accent)",
                    }}
                  />
                ) : null}
                {state.review && l.no === REVIEW_COMMENT_LINE + 1 ? (
                  <span
                    style={{
                      marginLeft: 22,
                      padding: "0 12px",
                      borderRadius: 6,
                      fontFamily: "var(--font-sans)",
                      fontSize: 15,
                      color: "var(--af-color-text)",
                      background: "var(--af-color-accent-soft)",
                      border: "1px solid var(--af-color-accent-line)",
                    }}
                  >
                    {state.review}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
        <div
          style={{
            height: termHeight,
            flex: "none",
            borderTop: "1px solid var(--af-color-border)",
            background: "var(--af-color-bg)",
            padding: "10px 22px",
            fontFamily: "var(--font-mono)",
            fontSize: 16,
            lineHeight: "25px",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            justifyContent: "flex-end",
          }}
        >
          {state.terminal.map((t, i) => (
            <div key={i} style={{ whiteSpace: "pre", color: toneColor[t.tone ?? "fg"] }}>
              {t.text}
            </div>
          ))}
        </div>
      </div>
      {/* Agent panel */}
      <div
        style={{
          width: 380,
          borderLeft: "1px solid var(--af-color-border)",
          padding: "18px 18px",
          background: "var(--af-color-surface-1)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <AgentCore state={state.agent} compact size={56} />
          <div>
            <p style={{ fontSize: 18, fontWeight: 600 }}>Engineer agent</p>
            <p
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 14,
                color: "var(--af-color-text-muted)",
              }}
            >
              {agentStateLabel[state.agent]}
            </p>
          </div>
        </div>
        <p
          style={{
            marginTop: 22,
            fontFamily: "var(--font-mono)",
            fontSize: 13,
            letterSpacing: "0.06em",
            color: "var(--af-color-text-subtle)",
          }}
        >
          PLAN · REQ-INV-014
        </p>
        <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
          {PLAN.map((step, i) => {
            const done = state.planAt > i || state.planAt >= PLAN.length;
            const running = state.planAt === i;
            return (
              <div
                key={step.text}
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  fontSize: 15.5,
                  lineHeight: 1.35,
                }}
              >
                {done ? (
                  <Check
                    size={18}
                    color="var(--af-color-success)"
                    style={{ flex: "none", marginTop: 1 }}
                  />
                ) : running ? (
                  <LoaderCircle
                    size={18}
                    color="var(--af-color-accent)"
                    style={{ flex: "none", marginTop: 1 }}
                  />
                ) : (
                  <CircleDashed
                    size={18}
                    color="var(--af-color-text-subtle)"
                    style={{ flex: "none", marginTop: 1 }}
                  />
                )}
                <span
                  style={{
                    color: done
                      ? "var(--af-color-text-muted)"
                      : running
                        ? "var(--af-color-text)"
                        : "var(--af-color-text-subtle)",
                  }}
                >
                  {step.text}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {overlay}
    </Window>
  );
}
