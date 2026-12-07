"use client";

import {
  Ban,
  Check,
  Cloud,
  CodeXml,
  Database,
  FolderGit2,
  GitBranch,
  Globe,
  Hammer,
  MessagesSquare,
  ShieldCheck,
  SquareKanban,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useId } from "react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { people, toolCall, toolFamilies, type ToolFamily } from "@/content/story";
import { useStoryClock } from "@/hooks/useStoryClock";
import { cn } from "@/lib/cn";

/** Generic icons only: no third-party logos. */
const familyIcon: Record<string, LucideIcon> = {
  git: GitBranch,
  repos: FolderGit2,
  files: CodeXml,
  db: Database,
  dev: Wrench,
  build: Hammer,
  browser: Globe,
  cloud: Cloud,
  project: SquareKanban,
  security: ShieldCheck,
  external: MessagesSquare,
};

const accessLabel: Record<ToolFamily["access"], string> = {
  allowed: "Allowed",
  approval: "Needs approval",
  "read-only": "Read-only",
};
const accessStyle: Record<ToolFamily["access"], string> = {
  allowed: "text-success",
  approval: "text-warning",
  "read-only": "text-info",
};

/* Story timing in milliseconds. */
const CHECK_AT = [1200, 1900, 2600, 3300];
const ASKED_AT = 4200;
const APPROVED_AT = 6200;
const RUN_AT = 7200;
const RESULT_AT = 8400;
const RECORD_AT = 9600;
const DENIED_AT = 11_000;
const END = 12_500;

type StepState = "waiting" | "active" | "done";

function Marker({ state, n }: { state: StepState; n: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-full border font-mono text-[11px] transition-colors duration-500",
        state === "done" && "border-success/50 bg-success-soft text-success",
        state === "active" && "border-accent bg-accent-soft text-accent",
        state === "waiting" && "border-line-strong text-subtle",
      )}
    >
      {state === "done" ? <Check className="size-3.5" strokeWidth={2.4} /> : n}
    </span>
  );
}

function Step({
  n,
  title,
  state,
  children,
}: {
  n: number;
  title: string;
  state: StepState;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <Marker state={state} n={n} />
      <div className="min-w-0 flex-1 pb-4">
        <p
          className={cn(
            "text-[13.5px] font-medium transition-colors duration-500",
            state === "waiting" ? "text-muted" : "text-fg",
          )}
        >
          {title}
        </p>
        {/* Kept in the layout while waiting, so nothing shifts when a step is reached. */}
        <div
          className={cn(
            "mt-1 text-[12.5px] leading-relaxed text-muted",
            state === "waiting" && "invisible",
          )}
        >
          {children}
        </div>
      </div>
    </li>
  );
}

/**
 * One governed tool call, step by step, and the tool families ForgeMCP is planned to connect.
 * The story plays once while on screen; under reduced motion the complete call is shown.
 * Nothing is called: every value comes from the synthetic story.
 */
export function ToolCallDemo() {
  const labelId = useId();
  const { ref, inView, t, mode, motionState, toggle } = useStoryClock({ end: END });
  const approver = people[toolCall.approval.by];
  const stateOf = (from: number, to: number): StepState =>
    t >= to ? "done" : t >= from ? "active" : "waiting";

  const checksDone = CHECK_AT.filter((at) => t >= at).length;
  const approved = t >= APPROVED_AT;

  return (
    <div
      ref={ref}
      {...previewRegionProps("ForgeMCP tool call", labelId)}
      data-offscreen={inView ? undefined : ""}
      className="window @container"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface-1 px-4 py-3 sm:px-5">
        <p className="font-mono text-[12px] text-muted">
          ForgeMCP <span className="text-subtle">· one governed tool call</span>
        </p>
        <PreviewLabel kind="illustrative-demo" className="ml-auto" id={labelId} />
        <StatusBadge status="planned" />
        {mode === "motion" ? (
          <MotionToggle state={motionState} subject="tool call demo" onToggle={toggle} />
        ) : null}
      </div>

      <div className="grid @4xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <div className="border-b border-line p-4 sm:p-6 @4xl:border-r @4xl:border-b-0">
          <ol>
            <Step n={1} title="An agent asks to use a tool" state={stateOf(-1, CHECK_AT[0]!)}>
              <span className="text-fg">{toolCall.agent}</span> requests{" "}
              <span className="font-mono text-[12px] text-fg">{toolCall.tool}</span>
              <span className="mt-0.5 block font-mono text-[11.5px] text-subtle">
                {toolCall.target}
              </span>
            </Step>

            <Step
              n={2}
              title="The request is checked before anything runs"
              state={stateOf(CHECK_AT[0]!, CHECK_AT[3]!)}
            >
              <ul className="mt-1 grid gap-1.5 @md:grid-cols-2">
                {toolCall.checks.map((check, i) => (
                  <li
                    key={check.label}
                    className={cn(
                      "flex items-start gap-2 rounded-lg border border-line bg-surface-1 px-2.5 py-1.5",
                      i >= checksDone && "invisible",
                    )}
                  >
                    <Check
                      aria-hidden="true"
                      className="mt-0.5 size-3.5 shrink-0 text-success"
                      strokeWidth={2.4}
                    />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-medium text-fg">{check.label}</span>
                      <span className="block text-[11.5px] leading-snug text-muted">
                        {check.detail}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Step>

            <Step n={3} title="A person approves it" state={stateOf(ASKED_AT, APPROVED_AT)}>
              {approved ? (
                <>
                  Approved by <span className="text-fg">{approver.name}</span>, {approver.role}
                </>
              ) : (
                <>
                  Waiting for <span className="text-fg">{approver.name}</span>. The agent is paused.
                </>
              )}
              <span className="mt-0.5 block font-mono text-[11.5px] text-subtle">
                {toolCall.approval.id} · {toolCall.approval.note}
              </span>
            </Step>

            <Step n={4} title="ForgeMCP runs the tool" state={stateOf(RUN_AT, RESULT_AT)}>
              With a short-lived credential limited to this repository. The agent never holds the
              credential.
            </Step>

            <Step n={5} title="The real result comes back" state={stateOf(RESULT_AT, RESULT_AT)}>
              <span className="text-fg">{toolCall.result}</span>
            </Step>

            <Step
              n={6}
              title="Everything is linked in one record"
              state={stateOf(RECORD_AT, RECORD_AT)}
            >
              <span className="font-mono text-[11.5px]">{toolCall.record}</span>
            </Step>
          </ol>

          <div
            className={cn(
              "flex items-start gap-3 rounded-xl border border-danger/40 bg-danger-soft px-3.5 py-3",
              t < DENIED_AT && "invisible",
            )}
          >
            <Ban
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-danger"
              strokeWidth={2}
            />
            <p className="min-w-0 text-[12.5px] leading-relaxed text-muted">
              <span className="font-medium text-fg">And a request that is refused: </span>
              <span className="font-mono text-[12px] text-fg">{toolCall.denied.tool}</span>
              <span className="block">
                {toolCall.denied.reason} Nothing runs, and the refusal is recorded.
              </span>
            </p>
          </div>
        </div>

        <div className="bg-bg-raised/60 p-4 sm:p-6">
          <p className="text-[13.5px] font-medium text-fg">What agents can reach, and how</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Each family of tools has an access level set by your organization&apos;s policy. These
            levels are an example.
          </p>
          <ul className="mt-4 grid gap-1.5 @md:grid-cols-2 @4xl:grid-cols-1 @6xl:grid-cols-2">
            {toolFamilies.map((family) => {
              const Icon = familyIcon[family.id] ?? Wrench;
              const inUse = family.id === "git" && t < RECORD_AT;
              return (
                <li
                  key={family.id}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg border bg-surface-1 px-3 py-2 transition-colors duration-500",
                    inUse ? "border-accent" : "border-line",
                  )}
                >
                  <Icon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-accent"
                    strokeWidth={1.7}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] leading-snug text-fg">{family.label}</span>
                    <span className="block text-[11.5px] leading-snug text-subtle">
                      {family.examples}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-[10.5px] tracking-wide uppercase",
                      accessStyle[family.access],
                    )}
                  >
                    {accessLabel[family.access]}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
