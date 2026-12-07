"use client";

import { Activity, ChartGantt, Sparkles, SquareKanban } from "lucide-react";
import { useId } from "react";
import { MotionToggle } from "@/components/ui/MotionToggle";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { project } from "@/content/story";
import { useStoryClock } from "@/hooks/useStoryClock";
import { useTabs } from "@/hooks/useTabs";
import { cn } from "@/lib/cn";
import { activityAt, FINAL_STEP, stepAt, STORY_END, sprintCounts } from "./script";
import { ActivityLine, ActivityView, Avatar, BoardView, SummaryView, TimelineView } from "./views";

const TABS = [
  { id: "board", label: "Board", icon: SquareKanban },
  { id: "timeline", label: "Timeline", icon: ChartGantt },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "summary", label: "Summary", icon: Sparkles },
] as const;

/**
 * Concept of the planned project workspace: a board, a timeline with dependencies, an activity
 * feed with notifications and approvals, and an AI summary, all for one synthetic project.
 *
 * A short scripted story plays once while the demo is on screen (a pull request is opened, a
 * reviewer asks for a change, a migration is blocked on an approval, the summary is refreshed).
 * Under reduced motion, and without JavaScript, it shows the complete state. It reads only the
 * synthetic data in story.ts and sends nothing.
 */
export function ProjectWorkspaceDemo() {
  const labelId = useId();
  const { ref, inView, t, mode, motionState, toggle } = useStoryClock({ end: STORY_END });
  const { active, tabProps, panelProps } = useTabs(TABS.length);
  const step = stepAt(t);
  const latest = activityAt(step)[0]!;
  const counts = sprintCounts(step);
  const view = TABS[active]!.id;

  return (
    <div
      ref={ref}
      {...previewRegionProps("Project workspace", labelId)}
      data-offscreen={inView ? undefined : ""}
      className="window @container"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface-1 px-4 py-3 sm:px-5">
        <p className="font-mono text-[12px] text-muted">
          {project.org} / {project.name}{" "}
          <span className="text-subtle">
            · {project.sprint.name} · {counts.done} of {project.sprint.total} done
          </span>
        </p>
        <PreviewLabel kind="concept-preview" className="ml-auto" id={labelId} />
        <StatusBadge status="planned" />
        {mode === "motion" ? (
          <MotionToggle state={motionState} subject="project workspace demo" onToggle={toggle} />
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line px-4 py-2.5 sm:px-5">
        <div
          role="tablist"
          aria-label="Project workspace views"
          className="flex gap-1 rounded-lg border border-line bg-surface-1 p-1"
        >
          {TABS.map((tab, i) => {
            const Icon = tab.icon;
            const selected = i === active;
            const fresh = tab.id === "summary" && mode === "motion" && step >= FINAL_STEP;
            return (
              <button
                key={tab.id}
                {...tabProps(i)}
                className={cn(
                  "relative flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors",
                  selected ? "bg-surface-3 text-fg shadow-sm" : "text-muted hover:text-fg",
                )}
              >
                <Icon aria-hidden="true" className="hidden size-3.5 @lg:block" strokeWidth={1.8} />
                {tab.label}
                {fresh && !selected ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 size-1.5 rounded-full bg-accent"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
        <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-[12.5px] leading-snug text-muted">
          <span className="mt-px">
            <Avatar who={latest.actor} />
          </span>
          <span className="min-w-0">
            <ActivityLine item={latest} />
            <span className="text-subtle"> · {latest.time}</span>
          </span>
        </p>
      </div>

      <div {...panelProps} className="p-4 sm:p-5">
        {view === "board" ? <BoardView step={step} /> : null}
        {view === "timeline" ? <TimelineView step={step} /> : null}
        {view === "activity" ? <ActivityView step={step} /> : null}
        {view === "summary" ? <SummaryView step={step} /> : null}
      </div>
    </div>
  );
}
