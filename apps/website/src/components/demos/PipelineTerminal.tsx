"use client";

import {
  Check,
  CircleAlert,
  CircleDashed,
  CirclePause,
  LoaderCircle,
  TerminalSquare,
  Wrench,
} from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { progress, useStoryClock } from "@/hooks/useStoryClock";
import { useTabs } from "@/hooks/useTabs";
import { cn } from "@/lib/cn";

/*
 * A scripted `forge verify` run for a fictional repository. Every line is synthetic: this is
 * not output from AgentForge, which has not been built yet, and not a real scan of anything.
 */

type Tone = "cmd" | "muted" | "fg" | "ok" | "warn" | "fail" | "accent";
interface Line {
  at: number;
  text: string;
  tone: Tone;
  /** Renders a progress bar that fills between `at` and `until`. */
  until?: number;
}

const TESTS_DONE = 4300;
const LINES: Line[] = [
  { at: 0, text: "forge verify --repo acme/inventory --ref task/reserve-ttl", tone: "cmd" },
  {
    at: 700,
    text: "run_9c17 · sandbox docker · egress denied · policy org-default@v12",
    tone: "muted",
  },
  { at: 1400, text: "▸ tests", tone: "fg", until: TESTS_DONE },
  { at: TESTS_DONE, text: "  142 passed · 0 failed · 3 skipped", tone: "ok" },
  { at: 5200, text: "▸ secret scan          no findings", tone: "ok" },
  { at: 6200, text: "▸ dependency scan      1 finding  FINDING-SYN-0042  moderate", tone: "warn" },
  {
    at: 6900,
    text: "  pkg:npm/example-parser@1.4.2 → fixed in 1.4.3 · agent proposes upgrade",
    tone: "muted",
  },
  { at: 8100, text: "▸ static analysis      FAIL  query built from user input", tone: "fail" },
  {
    at: 8700,
    text: "  src/reports/export.ts:41 · rule sql-injection · severity high",
    tone: "muted",
  },
  { at: 9800, text: "  agent patch: parameterized query (+4 −2) · rerun", tone: "accent" },
  { at: 11200, text: "▸ static analysis      pass (rerun)", tone: "ok" },
  { at: 12200, text: "▸ sbom                 CycloneDX · 214 components", tone: "ok" },
  { at: 13200, text: "▸ build                image sha256:7be1…40d2", tone: "ok" },
  { at: 14200, text: "▸ sign + provenance    signed · provenance attached", tone: "ok" },
  {
    at: 15200,
    text: "▸ deploy plan          staging · 2 services · rollback to previous digest",
    tone: "fg",
  },
  { at: 16300, text: "⏸ awaiting approval    deploy to staging · release manager", tone: "warn" },
];
const END = 20000;

type StageState = "pending" | "running" | "pass" | "warn" | "fail" | "fixed" | "waiting";
const STAGES: Array<{ name: string; state: (t: number) => StageState }> = [
  { name: "Tests", state: (t) => (t < 1400 ? "pending" : t < TESTS_DONE ? "running" : "pass") },
  { name: "Secret scan", state: (t) => (t < 4600 ? "pending" : t < 5200 ? "running" : "pass") },
  {
    name: "Dependency scan",
    state: (t) => (t < 5400 ? "pending" : t < 6200 ? "running" : "warn"),
  },
  {
    name: "Static analysis",
    state: (t) =>
      t < 7300
        ? "pending"
        : t < 8100
          ? "running"
          : t < 9800
            ? "fail"
            : t < 11200
              ? "running"
              : "fixed",
  },
  { name: "SBOM", state: (t) => (t < 11600 ? "pending" : t < 12200 ? "running" : "pass") },
  { name: "Build", state: (t) => (t < 12500 ? "pending" : t < 13200 ? "running" : "pass") },
  { name: "Sign", state: (t) => (t < 13600 ? "pending" : t < 14200 ? "running" : "pass") },
  {
    name: "Deploy plan",
    state: (t) => (t < 14700 ? "pending" : t < 16300 ? "running" : "waiting"),
  },
];

const toneClass: Record<Tone, string> = {
  cmd: "text-fg",
  muted: "text-subtle",
  fg: "text-fg",
  ok: "text-success",
  warn: "text-warning",
  fail: "text-danger",
  accent: "text-accent",
};

function StageIcon({ state }: { state: StageState }) {
  const cls = "size-3.5 shrink-0";
  switch (state) {
    case "pending":
      return <CircleDashed aria-hidden="true" className={cn(cls, "text-subtle")} />;
    case "running":
      return <LoaderCircle aria-hidden="true" className={cn(cls, "animate-spin text-accent")} />;
    case "pass":
      return <Check aria-hidden="true" className={cn(cls, "text-success")} strokeWidth={2.5} />;
    case "fixed":
      return <Wrench aria-hidden="true" className={cn(cls, "text-success")} />;
    case "warn":
      return <CircleAlert aria-hidden="true" className={cn(cls, "text-warning")} />;
    case "fail":
      return <CircleAlert aria-hidden="true" className={cn(cls, "text-danger")} />;
    case "waiting":
      return <CirclePause aria-hidden="true" className={cn(cls, "text-warning")} />;
  }
}

const stageLabel: Record<StageState, string> = {
  pending: "queued",
  running: "running",
  pass: "pass",
  fixed: "fixed, pass",
  warn: "1 finding",
  fail: "fail",
  waiting: "needs approval",
};

const SUITES: Array<[string, number, number]> = [
  ["reservations.spec.ts", 18, 0],
  ["stock-levels.spec.ts", 24, 0],
  ["expiry-worker.spec.ts", 9, 0],
  ["api.contract.spec.ts", 31, 0],
  ["migrations.spec.ts", 12, 0],
  ["ui/stock-table.spec.ts", 48, 3],
];

const LOGS: Array<[number, string, string, string]> = [
  [700, "info", "run.start", "policy=org-default@v12 backend=docker egress=deny"],
  [1400, "info", "tool.exec", "argv=[pnpm,test] cwd=/workspace timeout=600s"],
  [TESTS_DONE, "info", "tool.exit", "code=0 duration=2.9s stdout=ref:blob/91ce"],
  [6200, "warn", "finding", "FINDING-SYN-0042 scanner=sca severity=moderate"],
  [8100, "error", "finding", "rule=sql-injection file=src/reports/export.ts:41"],
  [9800, "info", "policy.decision", "edit_file allowed scope=task/reserve-ttl"],
  [11200, "info", "tool.exit", "code=0 step=static-analysis attempt=2"],
  [14200, "info", "artifact.signed", "digest=sha256:7be1…40d2 key=kms:release-1"],
  [16300, "info", "approval.requested", "action=deploy env=staging expires=30m"],
];

const EVIDENCE: Array<{ at: number; id: string; what: string; link: string }> = [
  { at: 1400, id: "ev_51a0", what: "Tool invocation: pnpm test, exit 0", link: "observed" },
  {
    at: 6200,
    id: "ev_51a7",
    what: "Finding FINDING-SYN-0042 with scanner version",
    link: "observed",
  },
  { at: 9800, id: "ev_51b2", what: "Patch diff hash and policy decision", link: "observed" },
  { at: 12200, id: "ev_51c0", what: "SBOM digest linked to build", link: "corroborated" },
  { at: 14200, id: "ev_51c4", what: "Image digest and signature key ID", link: "corroborated" },
  {
    at: 16300,
    id: "ev_51c9",
    what: "Approval request bound to the exact deploy plan",
    link: "observed",
  },
];

const TABS = ["Terminal", "Tests", "Logs", "Evidence"] as const;

function rel(ms: number) {
  const s = ms / 1000;
  return `+${s.toFixed(1).padStart(4, "0")}s`;
}

export function PipelineTerminal() {
  const labelId = useId();
  const { ref, inView, t, mode, motionState, toggle } = useStoryClock({ end: END, tick: 100 });
  const { active, tabProps, panelProps } = useTabs(TABS.length);
  const scrollRef = useRef<HTMLDivElement>(null);
  const visible = LINES.filter((l) => t >= l.at);
  const done = t >= 16300;

  // Keep the newest terminal line in view as the transcript grows.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && active === 0) el.scrollTop = el.scrollHeight;
  }, [visible.length, active]);

  return (
    <div
      ref={ref}
      {...previewRegionProps("Verify pipeline", labelId)}
      data-offscreen={inView ? undefined : ""}
      className="window overflow-hidden"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
        <TerminalSquare aria-hidden="true" className="size-4 text-muted" strokeWidth={1.7} />
        <span className="font-mono text-[12px] text-muted">
          acme/inventory <span className="text-subtle">· verify pipeline</span>
        </span>
        <PreviewLabel kind="illustrative-demo" className="ml-auto" id={labelId} />
        {mode === "motion" ? (
          <MotionToggle state={motionState} subject="pipeline demo" onToggle={toggle} />
        ) : null}
      </div>

      <div className="grid md:grid-cols-[minmax(0,1fr)_250px]">
        <div className="min-w-0 bg-bg">
          <div
            role="tablist"
            aria-label="Pipeline output"
            className="flex gap-1 border-b border-line px-3 pt-2"
          >
            {TABS.map((name, i) => (
              <button
                key={name}
                {...tabProps(i)}
                className={cn(
                  "relative rounded-t-md px-3 py-2 text-[12px] transition-colors",
                  i === active ? "text-fg" : "text-subtle hover:text-muted",
                )}
              >
                {name}
                {name === "Evidence" ? (
                  <span className="ml-1.5 rounded bg-surface-3 px-1 font-mono text-[10px] text-muted">
                    {EVIDENCE.filter((e) => t >= e.at).length}
                  </span>
                ) : null}
                <span
                  className={cn(
                    "absolute inset-x-2 -bottom-px h-px transition-colors",
                    i === active ? "bg-accent" : "bg-transparent",
                  )}
                />
              </button>
            ))}
          </div>

          <div
            {...panelProps}
            className="h-[330px] bg-bg font-mono text-[12px] leading-[1.75] sm:h-[372px]"
          >
            {active === 0 ? (
              <div ref={scrollRef} className="h-full overflow-hidden px-4 py-3">
                {visible.map((l, i) => {
                  const fill = l.until ? progress(t, l.at, l.until) : 0;
                  return (
                    <p
                      key={i}
                      className={cn(
                        "animate-fade-up whitespace-pre-wrap break-words",
                        toneClass[l.tone],
                      )}
                    >
                      {l.tone === "cmd" ? <span className="mr-2 text-accent">$</span> : null}
                      {l.text}
                      {l.until ? (
                        <span className="ml-3 inline-flex items-center gap-2 align-middle">
                          <span className="inline-block h-1.5 w-28 overflow-hidden rounded-full bg-surface-3">
                            <span
                              className="block h-full origin-left rounded-full bg-accent"
                              style={{ transform: `scaleX(${fill})` }}
                            />
                          </span>
                          <span className="text-subtle tabular-nums">
                            {Math.round(fill * 145)}/145
                          </span>
                        </span>
                      ) : null}
                    </p>
                  );
                })}
                {!done ? (
                  <span className="inline-block h-[1.1em] w-[0.55em] translate-y-[3px] animate-[caret-blink_1s_steps(1)_infinite] bg-fg/80" />
                ) : null}
              </div>
            ) : null}

            {active === 1 ? (
              <div className="h-full overflow-auto px-4 py-3">
                {t < TESTS_DONE ? (
                  <p className="text-subtle">Tests are still running…</p>
                ) : (
                  <table className="w-full text-left">
                    <caption className="sr-only">Synthetic test results by suite</caption>
                    <thead className="text-subtle">
                      <tr>
                        <th className="pb-1 font-normal">Suite</th>
                        <th className="pb-1 text-right font-normal">Passed</th>
                        <th className="pb-1 text-right font-normal">Skipped</th>
                      </tr>
                    </thead>
                    <tbody>
                      {SUITES.map(([name, pass, skip]) => (
                        <tr key={name} className="border-t border-line">
                          <td className="py-1.5 text-fg">
                            <Check
                              aria-hidden="true"
                              className="mr-2 inline size-3 text-success"
                              strokeWidth={2.5}
                            />
                            {name}
                          </td>
                          <td className="py-1.5 text-right text-success tabular-nums">{pass}</td>
                          <td
                            className={cn(
                              "py-1.5 text-right tabular-nums",
                              skip ? "text-warning" : "text-subtle",
                            )}
                          >
                            {skip}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {t >= TESTS_DONE ? (
                  <p className="mt-3 text-[11px] leading-relaxed text-subtle">
                    3 skipped: visual baselines not yet approved. Skipped is reported as skipped,
                    never as passed.
                  </p>
                ) : null}
              </div>
            ) : null}

            {active === 2 ? (
              <div className="h-full overflow-auto px-4 py-3">
                {LOGS.filter(([at]) => t >= at).map(([at, level, ev, msg]) => (
                  <p key={`${at}-${ev}`} className="whitespace-pre-wrap break-words">
                    <span className="text-subtle">{rel(at)} </span>
                    <span
                      className={cn(
                        level === "warn"
                          ? "text-warning"
                          : level === "error"
                            ? "text-danger"
                            : "text-info",
                      )}
                    >
                      {level.padEnd(5)}
                    </span>{" "}
                    <span className="text-fg">{ev}</span> <span className="text-muted">{msg}</span>
                  </p>
                ))}
              </div>
            ) : null}

            {active === 3 ? (
              <div className="h-full overflow-auto px-4 py-3">
                <ul className="space-y-1.5">
                  {EVIDENCE.filter((e) => t >= e.at).map((e) => (
                    <li key={e.id} className="flex flex-wrap items-baseline gap-x-3">
                      <span className="text-accent">{e.id}</span>
                      <span className="min-w-0 flex-1 font-sans text-[13px] text-fg">{e.what}</span>
                      <span
                        className={cn(
                          "text-[11px]",
                          e.link === "observed" ? "text-info" : "text-success",
                        )}
                      >
                        {e.link}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-4 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 font-sans text-[12px] leading-relaxed text-fg">
                  Coverage gap: no runtime sensor is attached to this sandbox, so process-level
                  activity during the tests is not independently observed.
                </p>
              </div>
            ) : null}
          </div>
        </div>

        {/* Stage rail */}
        <div className="border-t border-line bg-surface-1/50 p-4 md:border-t-0 md:border-l">
          <p className="font-mono text-[10px] tracking-wide text-subtle uppercase">Stages</p>
          <ol className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 md:grid-cols-1">
            {STAGES.map((s) => {
              const st = s.state(t);
              return (
                <li key={s.name} className="flex items-center gap-2.5 text-[13px]">
                  <StageIcon state={st} />
                  <span className={cn("flex-1", st === "pending" ? "text-subtle" : "text-fg")}>
                    {s.name}
                  </span>
                  <span
                    className={cn(
                      "hidden font-mono text-[10px] sm:inline",
                      st === "fail"
                        ? "text-danger"
                        : st === "warn" || st === "waiting"
                          ? "text-warning"
                          : "text-subtle",
                    )}
                  >
                    {stageLabel[st]}
                  </span>
                </li>
              );
            })}
          </ol>
          <div
            className={cn(
              "mt-5 rounded-lg border p-3 text-[12px] leading-relaxed transition-colors duration-500",
              done ? "border-warning/40 bg-warning-soft text-fg" : "border-line text-subtle",
            )}
          >
            {done
              ? "Deploying to staging needs a release manager's approval. Nothing deploys on its own."
              : "Approval gates appear here when a stage needs a person."}
          </div>
        </div>
      </div>
    </div>
  );
}
