"use client";

import { Check, HeartPulse, RotateCcw, Undo2, UserCheck } from "lucide-react";
import { useId, useState } from "react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  environments,
  pipeline,
  project,
  release,
  releaseHistory,
  rolloutHealth,
} from "@/content/story";
import { useStoryClock } from "@/hooks/useStoryClock";
import { cn } from "@/lib/cn";

/** When each pipeline stage completes, in milliseconds. The approval and the rollout take longer. */
const DONE_AT = [1000, 2000, 3000, 4000, 5000, 6000, 8200, 10_700, 11_500];
const END = 12_500;
const STAGING = pipeline.findIndex((s) => s.id === "staging");
const ROLLOUT = pipeline.findIndex((s) => s.id === "rollout");
const ROLLOUT_STEPS = [10, 50, 100];

type StageState = "waiting" | "active" | "done";

/**
 * A governed release, from review to monitoring: the pipeline, the environments, the release
 * history and a rollback control. The story plays once while on screen; under reduced motion the
 * finished release is shown. The rollback changes only this component's state. No build,
 * deployment or infrastructure is involved.
 */
export function DeployFlowDemo() {
  const labelId = useId();
  const { ref, inView, t, mode, motionState, toggle } = useStoryClock({ end: END });
  const [rolledBack, setRolledBack] = useState(false);

  const stageState = (i: number): StageState =>
    t >= DONE_AT[i]! ? "done" : t >= (DONE_AT[i - 1] ?? 0) ? "active" : "waiting";
  const rolloutStart = DONE_AT[ROLLOUT - 1]!;
  const rolloutDone = t >= DONE_AT[ROLLOUT]!;
  const rolloutPercent = rolloutDone
    ? 100
    : t < rolloutStart
      ? 0
      : ROLLOUT_STEPS[Math.min(2, Math.floor((t - rolloutStart) / 800))]!;
  const live = rolledBack || !rolloutDone ? release.previous : release.version;

  const versionIn = (id: string) => {
    if (id === "production") return live;
    if (id === "staging") return t >= DONE_AT[STAGING]! ? release.version : release.previous;
    return release.version;
  };
  const historyState = (version: string, fallback: string) => {
    if (version === release.version) {
      if (rolledBack) return "rolled back";
      if (rolloutDone) return "live";
      return t >= rolloutStart ? "rolling out" : "awaiting approval";
    }
    if (version === release.previous) return rolledBack ? "live again" : fallback;
    return fallback;
  };

  return (
    <div
      ref={ref}
      {...previewRegionProps("ForgeDeploy release", labelId)}
      data-offscreen={inView ? undefined : ""}
      className="window @container"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface-1 px-4 py-3 sm:px-5">
        <p className="font-mono text-[12px] text-muted">
          ForgeDeploy{" "}
          <span className="text-subtle">
            · {project.service} {release.version}
          </span>
        </p>
        <PreviewLabel kind="illustrative-demo" className="ml-auto" id={labelId} />
        <StatusBadge status="planned" />
        {mode === "motion" ? (
          <MotionToggle state={motionState} subject="release demo" onToggle={toggle} />
        ) : null}
      </div>

      {/* Pipeline */}
      <ol
        aria-label="Release pipeline"
        className="grid gap-px border-b border-line bg-line @xl:grid-cols-2 @4xl:grid-cols-3"
      >
        {pipeline.map((stage, i) => {
          const state = stageState(i);
          return (
            <li key={stage.id} className="flex gap-3 bg-bg-raised px-4 py-3 sm:px-5">
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border font-mono text-[11px] transition-colors duration-500",
                  state === "done" && "border-success/50 bg-success-soft text-success",
                  state === "active" && "border-accent bg-accent-soft text-accent",
                  state === "waiting" && "border-line-strong text-subtle",
                )}
              >
                {state === "done" ? <Check className="size-3.5" strokeWidth={2.4} /> : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span
                    className={cn(
                      "text-[13.5px] font-medium transition-colors duration-500",
                      state === "waiting" ? "text-muted" : "text-fg",
                    )}
                  >
                    {stage.label}
                  </span>
                  <span className="font-mono text-[11px] text-subtle">{stage.by}</span>
                  {stage.gate ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-warning/50 bg-warning-soft px-1.5 py-px font-mono text-[10.5px] tracking-wide text-warning uppercase">
                      <UserCheck aria-hidden="true" className="size-3" strokeWidth={2} />
                      Human approval
                    </span>
                  ) : null}
                </p>
                <p
                  className={cn(
                    "mt-0.5 text-[12.5px] leading-snug text-muted",
                    state === "waiting" && "invisible",
                  )}
                >
                  {stage.id === "rollout" && state === "active"
                    ? `${rolloutPercent}% of traffic on ${release.version}`
                    : stage.detail}
                </p>
                {stage.id === "rollout" ? (
                  <span
                    aria-hidden="true"
                    className="mt-2 block h-1 overflow-hidden rounded-full bg-surface-3"
                  >
                    <span
                      className="block h-full origin-left rounded-full bg-accent transition-transform duration-700"
                      style={{ transform: `scaleX(${rolloutPercent / 100})` }}
                    />
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="grid @4xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        {/* Environments and health */}
        <div className="border-b border-line p-4 sm:p-6 @4xl:border-r @4xl:border-b-0">
          <p className="text-[12px] font-medium text-muted">Environments</p>
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {environments.map((env) => (
              <li
                key={env.id}
                className="min-w-0 rounded-lg border border-line bg-surface-1 px-2.5 py-2.5 sm:px-3"
              >
                <p className="truncate text-[12px] text-muted">{env.label}</p>
                <p className="mt-0.5 font-mono text-[17px] text-fg tabular-nums">
                  {versionIn(env.id)}
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-success">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                  {env.health}
                </p>
              </li>
            ))}
          </ul>

          <p className="mt-5 text-[12px] font-medium text-muted">
            <HeartPulse
              aria-hidden="true"
              className="mr-1.5 inline size-3.5 align-[-2px]"
              strokeWidth={1.8}
            />
            Production health, watched by ForgeObserve{" "}
            <span className="font-normal text-subtle">· simulated</span>
          </p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-[12px]">
            {[
              ["Error rate", rolloutHealth.errorRate],
              ["Latency (p95)", rolloutHealth.latencyP95],
              ["Instances", rolloutHealth.instances],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-subtle">{k}</dt>
                <dd className="mt-0.5 font-mono text-[13px] text-fg tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 text-[12px] leading-relaxed text-subtle">
            The artifact that passed the tests and the scan is the one that reaches production:{" "}
            <span className="font-mono text-[11.5px] text-muted">{release.artifact}</span>, approved
            as {release.approval}.
          </p>
        </div>

        {/* History and rollback */}
        <div className="bg-bg-raised/60 p-4 sm:p-6">
          <p className="text-[12px] font-medium text-muted">Release history</p>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {releaseHistory.map((entry) => {
              const state = historyState(entry.version, entry.state);
              return (
                <li key={entry.version} className="flex items-baseline gap-3 py-2.5 text-[12.5px]">
                  <span className="w-10 shrink-0 font-mono text-fg tabular-nums">
                    {entry.version}
                  </span>
                  <span className="min-w-0 flex-1 text-muted">
                    {entry.when} · approved by {entry.by}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-[10.5px] tracking-wide uppercase",
                      state.startsWith("live")
                        ? "text-success"
                        : state === "rolled back"
                          ? "text-warning"
                          : "text-subtle",
                    )}
                  >
                    {state}
                  </span>
                </li>
              );
            })}
          </ul>

          <div className="mt-4" aria-live="polite">
            {rolledBack ? (
              <div className="rounded-xl border border-warning/50 bg-warning-soft p-3.5 text-[12.5px] leading-relaxed">
                <p className="font-medium text-fg">Rolled back in this demo</p>
                <p className="mt-1 text-muted">
                  Production shows {release.previous} again. In the planned product a rollback
                  redeploys the previous verified artifact, needs its own approval and is recorded
                  with the release.
                </p>
                <button
                  type="button"
                  onClick={() => setRolledBack(false)}
                  className="mt-2.5 inline-flex items-center gap-1.5 text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
                >
                  <RotateCcw aria-hidden="true" className="size-3" />
                  Reset demo
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!rolloutDone}
                onClick={() => setRolledBack(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong px-4 text-[13px] text-fg transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Undo2 aria-hidden="true" className="size-3.5" strokeWidth={2} />
                Roll back to {release.previous}
              </button>
            )}
          </div>
          <p className="mt-4 text-[12px] leading-relaxed text-subtle">
            No real infrastructure is involved. Nothing is built, deployed or rolled back from this
            page.
          </p>
        </div>
      </div>
    </div>
  );
}
