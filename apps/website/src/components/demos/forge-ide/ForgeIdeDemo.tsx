"use client";

import {
  Check,
  ChevronDown,
  CircleDashed,
  FileCode2,
  FileText,
  Files,
  Fingerprint,
  FlaskConical,
  Folder,
  GitBranch,
  LoaderCircle,
  LockKeyhole,
  MessageSquareText,
  Search,
  SendHorizontal,
  ShieldCheck,
} from "lucide-react";
import { useId, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AgentCore, agentStateLabel, type AgentState } from "@/components/agent/AgentCore";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { useHydrated } from "@/hooks/useHydrated";
import { useInView } from "@/hooks/useInView";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/cn";
import { highlightLine } from "../highlight";
import {
  BUG_LINE_INDEX,
  CHAPTERS,
  END,
  FEED,
  FINAL_T,
  FIXED_LINE,
  PLAN,
  RESERVE_CHARS,
  RESERVE_CODE,
  REVIEW_COMMENT_LINE,
  SRS_DOC,
  STOCK_CHANGED_LINE,
  STOCK_CODE,
  TASK_TEXT,
  TERMINAL,
  TICK_MS,
  TYPE_END,
  TYPE_START,
  agentStateAt,
  chapterAt,
  chapterEnd,
  type Tone,
} from "./script";

type Decision = "approved" | "denied" | null;
type FileName = "stock.ts" | "SRS-INV-001.md" | "reserve.ts";
type LineKind = "add" | "remove" | "plain";

interface EditorLine {
  text: string;
  kind: LineKind;
  /** Marks the line the failing test points at. */
  problem?: boolean;
  caret?: boolean;
}

const toneText: Record<Tone, string> = {
  muted: "text-subtle",
  fg: "text-fg",
  success: "text-success",
  danger: "text-danger",
  warning: "text-warning",
  accent: "text-accent",
};

const stateDot: Record<AgentState, string> = {
  idle: "bg-subtle",
  thinking: "bg-accent",
  planning: "bg-accent",
  reading: "bg-accent",
  coding: "bg-accent",
  testing: "bg-info",
  reviewing: "bg-accent",
  awaiting: "bg-warning",
  done: "bg-success",
};

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

/* ------------------------------------------------------------------------------------------ */
/* Derived state                                                                               */
/* ------------------------------------------------------------------------------------------ */

function editorFileAt(t: number): FileName {
  if (t >= 9000 && t < 10200) return "SRS-INV-001.md";
  if (t >= 13200 && t < 22000) return "reserve.ts";
  if (t >= 23600) return "reserve.ts";
  return "stock.ts";
}

function reserveLines(t: number): { lines: EditorLine[]; cursor: number } {
  const typing = t < TYPE_END;
  const budget = typing
    ? Math.floor(clamp((t - TYPE_START) / (TYPE_END - TYPE_START), 0, 1) * RESERVE_CHARS)
    : RESERVE_CHARS;
  const lines: EditorLine[] = [];
  let left = budget;
  let cursor = 0;
  for (let i = 0; i < RESERVE_CODE.length; i++) {
    const full = RESERVE_CODE[i]!;
    if (left <= 0 && typing) break;
    const shown = typing ? full.slice(0, Math.max(0, left)) : full;
    const partial = typing && left <= full.length;
    left -= full.length + 1;
    cursor = i;
    if (i === BUG_LINE_INDEX && !typing) {
      if (t >= 29200 && t < 30600) {
        lines.push({ text: full, kind: "remove" });
        lines.push({ text: FIXED_LINE, kind: "add" });
        continue;
      }
      if (t >= 30600) {
        lines.push({ text: FIXED_LINE, kind: "plain" });
        continue;
      }
      lines.push({ text: full, kind: "plain", problem: t >= 28050 });
      continue;
    }
    lines.push({ text: shown, kind: "plain", caret: partial });
    if (partial) break;
  }
  return { lines, cursor };
}

function stockLines(t: number): EditorLine[] {
  return STOCK_CODE.flatMap<EditorLine>((text, i) => {
    if (i === STOCK_CHANGED_LINE && t >= 22000) {
      const exported = `export ${text}`;
      if (t < 23600)
        return [
          { text, kind: "remove" },
          { text: exported, kind: "add" },
        ];
      return [{ text: exported, kind: "plain" }];
    }
    return [{ text, kind: "plain" }];
  });
}

function planState(i: number, t: number, decision: Decision) {
  const item = PLAN[i]!;
  if (t < item.show) return "hidden" as const;
  if (i === PLAN.length - 1 && t >= item.run)
    return decision === "approved" ? ("done" as const) : ("approval" as const);
  if (t < item.run) return "pending" as const;
  if (t < item.done) return "running" as const;
  return "done" as const;
}

/* ------------------------------------------------------------------------------------------ */
/* Small presentational pieces                                                                 */
/* ------------------------------------------------------------------------------------------ */

function Caret() {
  return (
    <span className="ml-px inline-block h-[1.05em] w-[6px] translate-y-[2px] animate-caret bg-accent" />
  );
}

function PlanIcon({ state }: { state: ReturnType<typeof planState> }) {
  if (state === "done")
    return (
      <span className="grid size-4 shrink-0 place-items-center rounded-full bg-success-soft text-success">
        <Check className="size-2.5" strokeWidth={3} />
      </span>
    );
  if (state === "running")
    return (
      <LoaderCircle
        className="size-4 shrink-0 animate-[spin_1s_linear_infinite] text-accent"
        strokeWidth={2.2}
      />
    );
  if (state === "approval")
    return <LockKeyhole className="size-4 shrink-0 text-warning" strokeWidth={2} />;
  return <CircleDashed className="size-4 shrink-0 text-subtle" strokeWidth={1.8} />;
}

function FileRow({
  depth,
  name,
  icon = "code",
  active,
  badge,
  reading,
  fresh,
}: {
  depth: number;
  name: string;
  icon?: "code" | "doc" | "folder";
  active?: boolean;
  badge?: "A" | "M";
  reading?: boolean;
  fresh?: boolean;
}) {
  const Icon = icon === "folder" ? Folder : icon === "doc" ? FileText : FileCode2;
  return (
    <div
      className={cn(
        "relative flex h-[22px] items-center gap-1.5 pr-2 text-[12px] transition-colors duration-300",
        active ? "bg-accent-soft text-fg" : "text-muted",
        fresh && "animate-slide-in-right",
      )}
      style={{ paddingLeft: 10 + depth * 12 }}
    >
      {icon === "folder" ? (
        <ChevronDown className="size-3 shrink-0 text-subtle" strokeWidth={2} />
      ) : null}
      <Icon
        className={cn("size-3.5 shrink-0", icon === "folder" ? "text-subtle" : "text-info")}
        strokeWidth={1.7}
      />
      <span className={cn("truncate", reading && "text-shimmer")}>{name}</span>
      {badge ? (
        <span
          className={cn(
            "ml-auto font-mono text-[10.5px]",
            badge === "A" ? "text-success" : "text-warning",
          )}
        >
          {badge}
        </span>
      ) : null}
    </div>
  );
}

function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-px font-mono text-[10px] text-muted",
        className,
      )}
    >
      {children}
    </span>
  );
}

function MarkdownLine({ text }: { text: string }) {
  if (text.startsWith("# ")) return <span className="font-semibold text-fg">{text}</span>;
  if (text.startsWith("## ")) return <span className="font-medium text-accent">{text}</span>;
  const m = /^(REQ-[A-Z]+-\d+|Acceptance)(\s+)(.*)$/.exec(text);
  if (m)
    return (
      <>
        <span className="text-[var(--af-syntax-type)]">{m[1]}</span>
        {m[2]}
        <span className="text-fg/85">{m[3]}</span>
      </>
    );
  return <span className="text-fg/85">{text}</span>;
}

/* ------------------------------------------------------------------------------------------ */
/* Component                                                                                   */
/* ------------------------------------------------------------------------------------------ */

/**
 * Scripted, illustrative demonstration of the planned Forge IDE: an engineer gives a task, the
 * agent plans, reads, edits, runs real-looking tests, gets a review and stops for approval.
 * Everything is synthetic page state. It pauses off screen, offers pause and replay, and shows
 * a single complete state under reduced motion.
 */
export function ForgeIdeDemo({ className }: { className?: string }) {
  const labelId = useId();
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  const { ref, inView } = useInView<HTMLDivElement>();
  const [t, setT] = useState(0);
  const [mode, setMode] = useState<"init" | "motion" | "static">("init");
  const [playing, setPlaying] = useState(true);
  const [decision, setDecision] = useState<Decision>(null);

  // Decide between the animated story and a single static state once the real motion
  // preference is known (render-time adjustment; no effect pass).
  if (hydrated && reduced && mode !== "static") {
    setMode("static");
    setT(FINAL_T);
  } else if (hydrated && !reduced && mode !== "motion") {
    setMode("motion");
  }

  const running = mode === "motion" && inView && playing && decision === null;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(
      () => setT((p) => (p + TICK_MS >= END ? 0 : p + TICK_MS)),
      TICK_MS,
    );
    return () => window.clearInterval(id);
  }, [running]);

  const chapter = chapterAt(t);
  const agent: AgentState =
    decision === "approved" ? "done" : decision === "denied" ? "idle" : agentStateAt(t);

  const seek = (i: number) => {
    setDecision(null);
    if (mode === "motion" && playing) setT(CHAPTERS[i]!.start);
    else setT(Math.min(chapterEnd(i), END) - 400);
  };

  const onToggle = () => {
    if (decision !== null) {
      setDecision(null);
      setT(0);
      setPlaying(true);
      return;
    }
    setPlaying((p) => !p);
  };

  /* Agent panel */
  const composer =
    t >= 300 && t < 3600
      ? TASK_TEXT.slice(0, Math.floor(((t - 300) / 3000) * TASK_TEXT.length))
      : "";
  const taskSent = t >= 3600;
  const plan = PLAN.map((p, i) => ({ text: p.text, state: planState(i, t, decision) }));
  const visiblePlan = plan.filter((p) => p.state !== "hidden");
  const doneCount = plan.filter((p) => p.state === "done").length;
  const current = plan.find((p) => p.state === "running" || p.state === "approval");
  const feed = [
    ...FEED.filter((f) => f.at <= t),
    ...(decision === "approved"
      ? [{ at: t, text: "Approved by you. Push simulated.", tone: "success" as Tone }]
      : decision === "denied"
        ? [{ at: t, text: "Denied. Agent stopped and recorded it.", tone: "danger" as Tone }]
        : []),
  ].slice(-3);
  const tokens = Math.round(6 + (78 * Math.min(t, FINAL_T)) / FINAL_T);

  /* Explorer and editor */
  const file = editorFileAt(t);
  const tabs: FileName[] = ["stock.ts"];
  if (t >= 9000) tabs.push("SRS-INV-001.md");
  if (t >= 13200) tabs.push("reserve.ts");
  const sidebar = t >= 33500 ? "scm" : "explorer";

  let lines: EditorLine[] = [];
  // Which line the editor keeps in view: the scan band, the edited line, or the last line.
  let focusLine = 0;
  let scan: number | null = null;
  if (file === "SRS-INV-001.md") {
    lines = SRS_DOC.map((text) => ({ text, kind: "plain" }));
    scan = clamp(Math.floor((t - 9100) / (1000 / SRS_DOC.length)), 0, SRS_DOC.length - 1);
    focusLine = scan;
  } else if (file === "stock.ts") {
    lines = stockLines(t);
    if (t >= 10200 && t < 13000) {
      scan = clamp(Math.floor((t - 10300) / (2600 / STOCK_CODE.length)), 0, STOCK_CODE.length - 1);
      focusLine = scan;
    }
    if (t >= 22000) focusLine = STOCK_CHANGED_LINE + 1;
  } else {
    lines = reserveLines(t).lines;
    focusLine = t >= 33500 ? 0 : lines.length - 1;
  }
  const showReviewNote = file === "reserve.ts" && t >= 34300;

  /* Bottom panel */
  const termLines = TERMINAL.filter((l) => l.at <= t).map((l) => {
    if (!l.dur) return { text: l.text, tone: l.tone, typing: false };
    const n = Math.floor(clamp((t - l.at) / l.dur, 0, 1) * l.text.length);
    return { text: l.text.slice(0, Math.max(2, n)), tone: l.tone, typing: n < l.text.length };
  });
  const testsRunning = (t >= 25800 && t < 28050) || (t >= 30900 && t < 32400);
  const testsBadge =
    t >= 32400
      ? { text: "6/6", tone: "text-success" }
      : t >= 28050
        ? { text: "1 failed", tone: "text-danger" }
        : null;
  const problems = t >= 28050 && t < 30600 ? 1 : 0;

  // Keep the focus line visible without measuring in state: scroll the clipped editor directly.
  const editorRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const lh = parseFloat(getComputedStyle(el).getPropertyValue("--lh")) || 20;
    const visible = Math.floor(el.clientHeight / lh);
    const top = Math.max(0, (focusLine - visible + 4) * lh);
    el.scrollTop = focusLine <= 2 ? 0 : Math.min(top, el.scrollHeight - el.clientHeight);
  }, [focusLine, file, lines.length]);

  const approval = t >= CHAPTERS[6].start;
  const evidenceCard = t >= 35600;
  const evidenceCount = Math.min(14, Math.floor(t / 2700));
  const branch = t >= 12950 ? "feat/reservations" : "main";

  return (
    <div {...previewRegionProps("Forge IDE", labelId)} className={cn("relative", className)}>
      <p className="sr-only">
        Illustrative demo of the planned Forge IDE, scripted in this page with synthetic data. An
        engineer asks Forge to add stock reservations that expire. The engineer agent plans six
        steps, reads the requirement and the existing code, writes the implementation and tests,
        finds and fixes a failing test, gets a review from a separate reviewer agent, and stops to
        request approval before pushing. Nothing runs and nothing is pushed.
      </p>

      <div
        ref={ref}
        data-offscreen={inView ? undefined : ""}
        className="window @container relative text-left select-none"
      >
        {/* Title bar */}
        <div className="flex h-10 items-center gap-3 border-b border-line bg-surface-1 px-4">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-surface-3" />
            <span className="size-2.5 rounded-full bg-surface-3" />
            <span className="size-2.5 rounded-full bg-surface-3" />
          </div>
          <PreviewLabel kind="illustrative-demo" id={labelId} />
          <span
            aria-hidden="true"
            className="mx-auto hidden truncate text-[12px] text-muted @3xl:block"
          >
            inventory-service · Forge IDE
          </span>
          <div aria-hidden="true" className="ml-auto flex items-center gap-1.5">
            <Chip className="hidden @2xl:inline-flex">
              <ShieldCheck className="size-3" strokeWidth={2} /> policy: standard
            </Chip>
            <Chip className="hidden @md:inline-flex">docker · isolated</Chip>
          </div>
        </div>

        {/* Compact agent strip for narrow windows */}
        <div
          aria-hidden="true"
          className="flex items-center gap-2.5 border-b border-line bg-bg-raised px-3 py-2 @2xl:hidden"
        >
          <AgentCore state={agent} compact size={30} />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[12px] text-fg">
              Engineer agent
              <span className={cn("size-1.5 rounded-full", stateDot[agent])} />
              <span className="text-muted">{agentStateLabel[agent]}</span>
            </p>
            <p className="truncate font-mono text-[10.5px] text-subtle">
              {composer ? (
                <>
                  {composer}
                  <Caret />
                </>
              ) : (
                (current?.text ?? feed.at(-1)?.text ?? "Give Forge a task")
              )}
            </p>
          </div>
          <span className="font-mono text-[10.5px] text-subtle tabular">
            {doneCount}/{PLAN.length}
          </span>
        </div>

        {/* Body */}
        <div
          aria-hidden="true"
          className="grid h-[400px] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] [--lh:18px] @2xl:h-[520px] @2xl:grid-cols-[minmax(0,1fr)_236px] @2xl:[--lh:20px] @3xl:grid-cols-[184px_minmax(0,1fr)_252px] @5xl:h-[560px] @5xl:grid-cols-[44px_204px_minmax(0,1fr)_292px]"
        >
          {/* Activity bar */}
          <div className="hidden flex-col items-center gap-4 border-r border-line bg-surface-1 py-3.5 text-subtle @5xl:flex">
            <Files
              className={cn("size-[18px]", sidebar === "explorer" && "text-fg")}
              strokeWidth={1.6}
            />
            <Search className="size-[18px]" strokeWidth={1.6} />
            <GitBranch
              className={cn("size-[18px]", sidebar === "scm" && "text-fg")}
              strokeWidth={1.6}
            />
            <FlaskConical className="size-[18px]" strokeWidth={1.6} />
            <Fingerprint className="size-[18px]" strokeWidth={1.6} />
          </div>

          {/* Sidebar: explorer or source control */}
          <div className="hidden overflow-hidden border-r border-line bg-bg-raised @3xl:block">
            {sidebar === "explorer" ? (
              <div className="py-2.5">
                <p className="px-3 pb-2 text-[10.5px] tracking-wide text-subtle uppercase">
                  Explorer
                </p>
                <FileRow depth={0} name="docs" icon="folder" />
                <FileRow
                  depth={1}
                  name="SRS-INV-001.md"
                  icon="doc"
                  active={file === "SRS-INV-001.md"}
                  reading={t >= 9000 && t < 10200}
                />
                <FileRow depth={0} name="src" icon="folder" />
                <FileRow depth={1} name="inventory" icon="folder" />
                <FileRow depth={2} name="errors.ts" />
                <FileRow
                  depth={2}
                  name="stock.ts"
                  active={file === "stock.ts"}
                  reading={t >= 10200 && t < 13000}
                  badge={t >= 22000 ? "M" : undefined}
                />
                {t >= 13200 ? (
                  <>
                    <FileRow depth={1} name="reservations" icon="folder" fresh />
                    <FileRow
                      depth={2}
                      name="reserve.ts"
                      active={file === "reserve.ts"}
                      badge="A"
                      fresh
                    />
                  </>
                ) : null}
                {t >= 21200 ? <FileRow depth={2} name="reserve.test.ts" badge="A" fresh /> : null}
                <FileRow depth={1} name="db.ts" />
                <FileRow depth={1} name="time.ts" />
                <FileRow depth={0} name="package.json" icon="doc" />
              </div>
            ) : (
              <div className="animate-fade-up py-2.5">
                <p className="px-3 pb-2 text-[10.5px] tracking-wide text-subtle uppercase">
                  Source control
                </p>
                <p className="flex items-center gap-1.5 px-3 pb-1.5 text-[12px] text-fg">
                  <GitBranch className="size-3.5 text-subtle" strokeWidth={1.8} />
                  feat/reservations
                </p>
                <p className="px-3 pt-1 pb-1 text-[10.5px] text-subtle uppercase">Changes · 3</p>
                {(
                  [
                    ["reserve.ts", "A", "+24"],
                    ["reserve.test.ts", "A", "+58"],
                    ["stock.ts", "M", "+1 −1"],
                  ] as const
                ).map(([n, b, d]) => (
                  <div
                    key={n}
                    className="flex h-[22px] items-center gap-1.5 px-3 text-[12px] text-muted"
                  >
                    <FileCode2 className="size-3.5 text-info" strokeWidth={1.7} />
                    <span className="truncate">{n}</span>
                    <span className="ml-auto font-mono text-[10.5px] text-subtle">{d}</span>
                    <span
                      className={cn(
                        "font-mono text-[10.5px]",
                        b === "A" ? "text-success" : "text-warning",
                      )}
                    >
                      {b}
                    </span>
                  </div>
                ))}
                {t >= 34300 ? (
                  <div className="mx-2.5 mt-3 animate-pop-in rounded-lg border border-line bg-surface-1 p-2.5">
                    <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-fg">
                      <MessageSquareText className="size-3.5 text-accent" strokeWidth={1.8} />
                      Reviewer agent
                    </p>
                    <p className="mt-1 text-[11px] leading-snug text-muted">
                      No blocking findings. Document the default TTL in ADR-0004.
                    </p>
                    <p className="mt-1.5 font-mono text-[10px] text-subtle">
                      0 blocking · 1 suggestion
                    </p>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {/* Main: editor + bottom panel */}
          <div className="grid min-w-0 grid-rows-[auto_minmax(0,1fr)_150px] @2xl:grid-rows-[auto_minmax(0,1fr)_176px]">
            <div className="flex h-9 items-end gap-px overflow-hidden border-b border-line bg-surface-1 px-1.5 text-[12px]">
              {tabs.map((tab) => (
                <span
                  key={tab}
                  className={cn(
                    "flex h-8 shrink-0 items-center gap-1.5 rounded-t-md px-3",
                    tab === file
                      ? "border-x border-t border-line bg-bg-raised text-fg"
                      : "text-subtle",
                  )}
                >
                  {tab.endsWith(".md") ? (
                    <FileText className="size-3.5 text-info" strokeWidth={1.7} />
                  ) : (
                    <FileCode2 className="size-3.5 text-info" strokeWidth={1.7} />
                  )}
                  {tab}
                  {tab === "reserve.ts" && t < TYPE_END ? (
                    <span className="size-1.5 rounded-full bg-accent" />
                  ) : null}
                </span>
              ))}
            </div>

            {/* Editor */}
            <div
              ref={editorRef}
              className="relative overflow-hidden bg-bg-raised font-mono text-[11.5px] @2xl:text-[12.5px]"
            >
              <div className="relative py-2.5">
                {scan !== null ? (
                  <div
                    className="pointer-events-none absolute inset-x-0 z-10 border-l-2 border-accent bg-accent-soft transition-[top] duration-100 ease-linear"
                    style={{
                      top: `calc(var(--lh) * ${scan} + 10px)`,
                      height: "calc(var(--lh) * 2)",
                    }}
                  />
                ) : null}
                {lines.map((line, i) => (
                  <div key={`${file}-${i}`}>
                    <div
                      className={cn(
                        "flex h-[var(--lh)] items-center",
                        line.kind === "add" && "bg-[var(--af-diff-add-bg)]",
                        line.kind === "remove" && "bg-[var(--af-diff-remove-bg)]",
                      )}
                    >
                      <span
                        className={cn(
                          "w-[3px] shrink-0 self-stretch",
                          line.kind === "add" ||
                            (file === "reserve.ts" && line.kind === "plain" && t >= 13200)
                            ? "bg-[var(--af-diff-add-line)]"
                            : line.kind === "remove"
                              ? "bg-[var(--af-diff-remove-line)]"
                              : "bg-transparent",
                        )}
                      />
                      <span className="w-10 shrink-0 pr-3 text-right text-subtle tabular">
                        {i + 1}
                      </span>
                      <span
                        className={cn(
                          "whitespace-pre",
                          line.kind === "remove" && "line-through decoration-danger/60",
                          line.problem &&
                            "underline decoration-danger decoration-wavy underline-offset-4",
                        )}
                      >
                        {file === "SRS-INV-001.md" ? (
                          <MarkdownLine text={line.text} />
                        ) : (
                          highlightLine(line.text)
                        )}
                        {line.caret ? <Caret /> : null}
                      </span>
                    </div>
                    {showReviewNote && i === REVIEW_COMMENT_LINE ? (
                      <div className="my-1 mr-3 ml-[52px] flex animate-pop-in items-start gap-2 rounded-md border border-accent-line bg-accent-soft px-2.5 py-1.5 font-sans text-[11.5px] text-fg">
                        <MessageSquareText
                          className="mt-px size-3.5 shrink-0 text-accent"
                          strokeWidth={1.8}
                        />
                        <span>
                          <span className="font-medium">Reviewer agent:</span> document why the
                          default TTL is 15 minutes (ADR-0004).
                        </span>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom panel */}
            <div className="flex min-h-0 flex-col border-t border-line bg-surface-1">
              <div className="flex h-8 shrink-0 items-center gap-4 border-b border-line px-3 text-[10.5px] tracking-wide text-subtle uppercase">
                <span className="flex h-full items-center border-b border-accent text-fg">
                  Terminal
                </span>
                <span className="flex items-center gap-1.5">
                  Tests
                  {testsBadge ? (
                    <span className={cn("font-mono normal-case", testsBadge.tone)}>
                      {testsBadge.text}
                    </span>
                  ) : null}
                </span>
                <span className="hidden items-center gap-1.5 @md:flex">
                  Problems
                  {problems ? <span className="font-mono text-danger">{problems}</span> : null}
                </span>
                <span className="ml-auto hidden normal-case @xl:inline">ws-7f3a</span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-3 py-2 font-mono text-[11px] leading-[1.6] @2xl:text-[11.5px]">
                {termLines.slice(-7).map((l, i) => (
                  <p key={`${l.text.slice(0, 12)}-${i}`} className="truncate whitespace-pre">
                    {l.text.startsWith("$") ? (
                      <>
                        <span className="text-accent">❯</span>
                        <span className="text-fg">{l.text.slice(1)}</span>
                        {l.typing ? <Caret /> : null}
                      </>
                    ) : (
                      <span className={toneText[l.tone ?? "fg"]}>{l.text}</span>
                    )}
                  </p>
                ))}
                {testsRunning ? (
                  <p className="flex items-center gap-1.5 text-muted">
                    <LoaderCircle
                      className="size-3 animate-[spin_1s_linear_infinite]"
                      strokeWidth={2.4}
                    />
                    <span className="text-shimmer">running tests</span>
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          {/* Agent panel */}
          <div className="hidden min-h-0 flex-col border-l border-line bg-bg-raised @2xl:flex">
            <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-3.5">
              <AgentCore state={agent} compact size={30} />
              <span className="text-[13px] font-medium text-fg">Engineer agent</span>
              <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[10.5px] text-muted">
                <span className={cn("size-1.5 rounded-full", stateDot[agent])} />
                {agentStateLabel[agent]}
              </span>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-hidden px-3.5 py-3 [mask-image:linear-gradient(to_bottom,black_88%,transparent)]">
              {taskSent ? (
                <div className="animate-pop-in">
                  <p className="text-[10.5px] tracking-wide text-subtle uppercase">Task</p>
                  <p className="mt-1.5 rounded-lg rounded-tr-sm bg-surface-2 px-2.5 py-2 text-[12px] leading-snug text-fg">
                    {TASK_TEXT}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <Chip>REQ-INV-014</Chip>
                    <Chip>{branch}</Chip>
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-[10.5px] tracking-wide text-subtle uppercase">Task</p>
                  <p className="mt-1.5 text-[12px] text-subtle">Waiting for a task…</p>
                </div>
              )}

              {visiblePlan.length ? (
                <div>
                  <p className="flex items-center text-[10.5px] tracking-wide text-subtle uppercase">
                    Plan
                    <span className="ml-auto font-mono normal-case tabular">
                      {doneCount}/{PLAN.length}
                    </span>
                  </p>
                  <ul className="mt-1.5 space-y-1">
                    {visiblePlan.map((p) => (
                      <li
                        key={p.text}
                        className="flex animate-slide-in-right items-start gap-2 text-[11.5px] leading-snug"
                      >
                        <span className="mt-px">
                          <PlanIcon state={p.state} />
                        </span>
                        <span
                          className={cn(
                            p.state === "done" && "text-muted",
                            p.state === "pending" && "text-subtle",
                            (p.state === "running" || p.state === "approval") && "text-fg",
                          )}
                        >
                          {p.text}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {feed.length ? (
                <div>
                  <p className="text-[10.5px] tracking-wide text-subtle uppercase">Activity</p>
                  <ul className="mt-1.5 space-y-1 font-mono text-[10.5px]">
                    {feed.map((f) => (
                      <li
                        key={`${f.at}-${f.text}`}
                        className={cn(
                          "flex animate-fade-up gap-2 truncate",
                          toneText[f.tone ?? "muted"],
                        )}
                      >
                        <span className="text-subtle tabular">
                          {String(Math.floor(f.at / 1000)).padStart(2, "0")}s
                        </span>
                        <span className="truncate">{f.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            <div className="shrink-0 border-t border-line p-3">
              <div
                className={cn(
                  "flex min-h-[52px] items-start gap-2 rounded-lg border bg-surface-1 px-2.5 py-2 text-[12px] transition-colors",
                  composer ? "border-accent-line" : "border-line",
                )}
              >
                <span className={cn("flex-1 leading-snug", composer ? "text-fg" : "text-subtle")}>
                  {composer ? (
                    <>
                      {composer}
                      <Caret />
                    </>
                  ) : (
                    "Ask Forge or give feedback…"
                  )}
                </span>
                <SendHorizontal
                  className={cn("size-3.5 shrink-0", composer ? "text-accent" : "text-subtle")}
                  strokeWidth={1.8}
                />
              </div>
              <div className="mt-2 flex items-center gap-2 font-mono text-[10px] text-subtle">
                <span>budget</span>
                <span className="h-1 flex-1 overflow-hidden rounded-full bg-surface-3">
                  <span
                    className="block h-full rounded-full bg-accent/70 transition-[width] duration-300"
                    style={{ width: `${(tokens / 200) * 100}%` }}
                  />
                </span>
                <span className="tabular">{tokens}k / 200k tokens</span>
              </div>
            </div>
          </div>
        </div>

        {/* Status bar */}
        <div
          aria-hidden="true"
          className="flex h-7 items-center gap-4 overflow-hidden border-t border-line bg-surface-1 px-3 font-mono text-[10.5px] whitespace-nowrap text-subtle"
        >
          <span className="flex items-center gap-1">
            <GitBranch className="size-3" /> {branch}
          </span>
          <span className="hidden @xl:inline">evidence: {evidenceCount} records</span>
          <span className="hidden @3xl:inline">run-0192</span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className={cn("size-1.5 rounded-full", stateDot[agent])} />
            agent {agentStateLabel[agent].toLowerCase()}
          </span>
        </div>

        {/* Approval request: the one interactive surface inside the window */}
        {approval ? (
          <div className="absolute inset-x-0 top-10 bottom-7 z-20 grid place-items-center bg-bg/45 p-4 backdrop-blur-[2px]">
            <div
              role="group"
              aria-label="Approval request (illustrative)"
              className="w-full max-w-[400px] animate-pop-in rounded-2xl border border-warning/35 bg-bg-raised p-4 shadow-lg sm:p-5"
            >
              <div className="flex items-start gap-3">
                <AgentCore state={agent} compact size={36} />
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[13.5px] font-medium text-fg">
                    <LockKeyhole className="size-3.5 text-warning" strokeWidth={2} />
                    Approval required
                  </p>
                  <p className="mt-1 text-[12.5px] leading-snug text-muted">
                    Engineer agent wants to push{" "}
                    <span className="font-mono">feat/reservations</span> and open a pull request.
                  </p>
                </div>
              </div>
              <dl className="mt-3.5 grid grid-cols-[88px_1fr] gap-x-3 gap-y-1.5 rounded-lg border border-line bg-surface-1 px-3 py-2.5 text-[11.5px]">
                <dt className="text-subtle">Diff</dt>
                <dd className="font-mono text-fg/90">3 files · +83 −1</dd>
                <dt className="text-subtle">Tests</dt>
                <dd className="font-mono text-success">6 passed · exit 0</dd>
                <dt className="text-subtle">Review</dt>
                <dd className="font-mono text-fg/90">0 blocking · 1 suggestion</dd>
                <dt className="text-subtle">Policy</dt>
                <dd className="font-mono text-fg/90">push needs approval</dd>
                <dt className="text-subtle">Grant</dt>
                <dd className="font-mono text-fg/90">single use · 10 min</dd>
              </dl>
              {decision === null ? (
                <div className="mt-3.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setDecision("denied")}
                    className="h-8 flex-1 rounded-full border border-line-strong text-[12.5px] text-fg transition-colors hover:bg-surface-2"
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecision("approved")}
                    className="h-8 flex-1 rounded-full bg-inverse text-[12.5px] font-medium text-on-inverse transition-opacity hover:opacity-90"
                  >
                    Approve
                  </button>
                </div>
              ) : (
                <p
                  role="status"
                  className={cn(
                    "mt-3.5 rounded-lg px-3 py-2 text-[12px] leading-snug",
                    decision === "approved"
                      ? "bg-success-soft text-success"
                      : "bg-danger-soft text-danger",
                  )}
                >
                  {decision === "approved"
                    ? "Approved in this demo. Nothing was pushed: this is page state only."
                    : "Denied in this demo. The agent stops and records your decision."}
                </p>
              )}
              <p className="mt-2.5 text-center text-[10.5px] text-subtle">
                Illustrative demo. The approval binds to this exact action.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      {/* Layered evidence card, outside the window on wide screens */}
      {evidenceCard ? (
        <div
          aria-hidden="true"
          className="absolute top-[30%] -left-6 z-30 hidden w-[232px] animate-pop-in rounded-xl border border-line-strong bg-bg-raised/95 p-3 shadow-lg backdrop-blur xl:block"
        >
          <p className="flex items-center gap-1.5 text-[12px] font-medium text-fg">
            <Fingerprint className="size-3.5 text-accent" strokeWidth={1.8} />
            Evidence linked
            <span className="ml-auto rounded border border-info/40 bg-info-soft px-1 font-mono text-[9.5px] text-info">
              corroborated
            </span>
          </p>
          <ul className="mt-2 space-y-1 font-mono text-[10.5px] text-muted">
            <li>run-0192 · 14 records</li>
            <li>tool call → exec → commit</li>
            <li className="text-subtle">sha256:51f0…c3aa</li>
          </ul>
        </div>
      ) : null}

      {/* Chapter controls */}
      <div className="mt-5 flex items-center gap-3">
        {mode === "motion" ? (
          <MotionToggle
            state={decision !== null ? "finished" : playing ? "playing" : "paused"}
            subject="Forge IDE demo"
            onToggle={onToggle}
          />
        ) : null}
        <ol aria-label="Demo chapters" className="grid flex-1 grid-cols-7 gap-1.5">
          {CHAPTERS.map((c, i) => {
            const start = c.start;
            const end = chapterEnd(i);
            const fill = t >= end ? 1 : t <= start ? 0 : (t - start) / (end - start);
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => seek(i)}
                  aria-current={i === chapter ? "step" : undefined}
                  className="group block w-full rounded-md pt-1 text-left"
                >
                  <span className="block h-[3px] overflow-hidden rounded-full bg-surface-3">
                    <span
                      className="block h-full origin-left rounded-full bg-accent"
                      style={{ transform: `scaleX(${fill})` }}
                    />
                  </span>
                  <span
                    className={cn(
                      "mt-1.5 hidden truncate text-[12px] transition-colors sm:block",
                      i === chapter ? "text-fg" : "text-subtle group-hover:text-muted",
                    )}
                  >
                    <span className="font-mono text-subtle">{i + 1} </span>
                    {c.label}
                  </span>
                  <span className="sr-only sm:hidden">{c.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <p aria-hidden="true" className="mt-2 text-center text-[12px] text-muted sm:hidden">
        Step {chapter + 1} of {CHAPTERS.length} · {CHAPTERS[chapter]!.label}
      </p>
    </div>
  );
}
