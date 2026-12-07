import {
  AtSign,
  Bot,
  CircleCheck,
  Flag,
  GitPullRequest,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  UserCheck,
} from "lucide-react";
import { ScrollRegion } from "@/components/ui/ScrollRegion";
import {
  assigneeName,
  boardColumns,
  epics,
  milestones,
  people,
  project,
  projectSummary,
  taskStatusLabel,
  tasks,
  type ActivityItem,
  type Assignee,
  type Task,
  type TaskStatus,
} from "@/content/story";
import { cn } from "@/lib/cn";
import {
  activityAt,
  earlierDone,
  noticesAt,
  sprintCounts,
  summaryAt,
  taskState,
  type Notice,
} from "./script";

/* Views of the project workspace concept. Each takes the story step and renders that moment;
   none of them animates with CSS keyframes, so a paused or finished demo never hides content. */

const statusDot: Record<TaskStatus, string> = {
  backlog: "bg-subtle",
  todo: "bg-subtle",
  in_progress: "bg-accent",
  in_review: "bg-info",
  blocked: "bg-warning",
  done: "bg-success",
};

const statusBar: Record<TaskStatus, string> = {
  backlog: "border border-dashed border-line-strong bg-surface-2",
  todo: "border border-line-strong bg-surface-3",
  in_progress: "bg-accent",
  in_review: "bg-info",
  blocked: "bg-warning",
  done: "bg-success",
};

const epicName = Object.fromEntries(epics.map((e) => [e.id, e.name]));

export function Avatar({ who }: { who: Assignee }) {
  if (who.kind === "agent") {
    return (
      <span
        aria-hidden="true"
        className="grid size-5 shrink-0 place-items-center rounded-md border border-accent-line bg-accent-soft text-accent"
      >
        <Bot className="size-3" strokeWidth={2} />
      </span>
    );
  }
  const person = people[who.id];
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center rounded-full border text-[9px] font-semibold text-fg"
      style={{
        borderColor: person.tint,
        background: `color-mix(in oklab, ${person.tint} 16%, transparent)`,
      }}
    >
      {person.initials}
    </span>
  );
}

/* Board ---------------------------------------------------------------------------------------- */

function BoardCard({ task, step }: { task: Task; step: number }) {
  const s = taskState(task, step);
  return (
    <li
      className={cn(
        "rounded-lg border bg-surface-1 px-3 py-2.5 transition-colors duration-700",
        s.status === "blocked" ? "border-warning/60" : "border-line",
      )}
    >
      <p className="flex items-baseline justify-between gap-2 font-mono text-[11px] text-subtle">
        <span>{task.id}</span>
        <span className="truncate">{epicName[task.epic]}</span>
      </p>
      <p className="mt-1 text-[13px] leading-snug text-fg">{task.title}</p>
      {task.assignee ? (
        <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
          <Avatar who={task.assignee} />
          <span className="truncate">{assigneeName(task.assignee)}</span>
        </p>
      ) : null}
      {s.link ? (
        <p className="mt-2 flex items-start gap-1.5 font-mono text-[11px] leading-snug text-success">
          <GitPullRequest aria-hidden="true" className="mt-px size-3 shrink-0" strokeWidth={2} />
          {s.link}
        </p>
      ) : null}
      {s.note ? (
        <p className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-muted">
          <MessageSquare aria-hidden="true" className="mt-0.5 size-3 shrink-0" strokeWidth={2} />
          {s.note}
        </p>
      ) : null}
      {s.blocker ? (
        <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-snug text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3 shrink-0" strokeWidth={2} />
          {s.blocker}
        </p>
      ) : null}
    </li>
  );
}

export function BoardView({ step }: { step: number }) {
  const counts = sprintCounts(step);
  const backlog = tasks.filter((t) => t.status === "backlog");
  return (
    <div>
      <div className="grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-5">
        {boardColumns.map((column) => {
          const cards = tasks.filter((t) => taskState(t, step).status === column);
          return (
            <div
              key={column}
              role="group"
              aria-label={`${taskStatusLabel[column]}: ${counts[column]} tasks`}
              className="rounded-xl border border-line bg-bg-raised/60 p-2.5"
            >
              <p className="flex items-center justify-between px-1 pb-2.5 text-[12px] font-medium text-muted">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn("size-1.5 rounded-full", statusDot[column])}
                  />
                  {taskStatusLabel[column]}
                </span>
                <span className="font-mono font-normal text-subtle tabular-nums">
                  {counts[column]}
                </span>
              </p>
              <ul className="grid gap-2">
                {cards.map((task) => (
                  <BoardCard key={task.id} task={task} step={step} />
                ))}
              </ul>
              {cards.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-[12px] text-subtle">
                  Nothing here yet
                </p>
              ) : null}
              {column === "done" ? (
                <p className="px-1 pt-2.5 text-[11.5px] text-subtle">
                  and {earlierDone} finished earlier in this sprint
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[12px] text-subtle">
        Backlog:{" "}
        {backlog.map((t) => (
          <span key={t.id} className="text-muted">
            <span className="font-mono text-[11px]">{t.id}</span> {t.title}
          </span>
        ))}
        . Stories and tasks belong to epics; each card shows the engineering work linked to it.
      </p>
    </div>
  );
}

/* Timeline ------------------------------------------------------------------------------------- */

const ROW_H = 30;
/** Week starts on the visible range, Nov 3 to Nov 21. */
const TICKS = [
  { at: 0, label: "Nov 3" },
  { at: 7 / 18, label: "Nov 10" },
  { at: 14 / 18, label: "Nov 17" },
];
const TODAY = 0.52;
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

export function TimelineView({ step }: { step: number }) {
  const rowOf = Object.fromEntries(tasks.map((t, i) => [t.id, i + 1]));
  const mid = (row: number) => row * ROW_H + ROW_H / 2;
  const links = tasks.flatMap((task) =>
    (task.dependsOn ?? []).map((depId) => {
      const dep = tasks.find((t) => t.id === depId)!;
      const to = task.span[0] * 100;
      const x = Math.max(0, to - 1.6);
      const from = dep.span[1] * 100;
      const y1 = mid(rowOf[depId]!);
      const y2 = mid(rowOf[task.id]!);
      const start =
        from < x ? `M${from.toFixed(2)} ${y1}H${x.toFixed(2)}` : `M${x.toFixed(2)} ${y1}`;
      return { key: `${depId}-${task.id}`, d: `${start}V${y2}H${to.toFixed(2)}` };
    }),
  );

  return (
    <div>
      <ScrollRegion label="Project timeline">
        <div className="relative min-w-[680px]">
          {/* Axis */}
          <div
            aria-hidden="true"
            className="grid grid-cols-[230px_minmax(0,1fr)_88px] font-mono text-[11px] text-subtle"
          >
            <span />
            <span className="relative block h-6">
              {TICKS.map((tick) => (
                <span key={tick.label} className="absolute top-0" style={{ left: pct(tick.at) }}>
                  {tick.label}
                </span>
              ))}
              <span
                className="absolute top-0 -translate-x-1/2 rounded bg-accent-soft px-1 text-accent"
                style={{ left: pct(TODAY) }}
              >
                Today
              </span>
            </span>
            <span />
          </div>

          {/* Grid lines, sprint band, today and dependency lines, behind and over the rows */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-6 right-[88px] bottom-0 left-[230px]"
          >
            <span
              className="absolute inset-y-0 rounded-md bg-surface-2/50"
              style={{ left: pct(7 / 18), right: 0 }}
            />
            {TICKS.map((tick) => (
              <span
                key={tick.label}
                className="absolute inset-y-0 border-l border-line"
                style={{ left: pct(tick.at) }}
              />
            ))}
            <span
              className="absolute inset-y-0 border-l border-dashed border-accent"
              style={{ left: pct(TODAY) }}
            />
            <svg
              viewBox={`0 0 100 ${(tasks.length + 1) * ROW_H}`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full text-subtle"
            >
              {links.map((link) => (
                <path
                  key={link.key}
                  d={link.d}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          </div>

          <ul className="relative">
            <li
              className="grid grid-cols-[230px_minmax(0,1fr)_88px] items-center"
              style={{ height: ROW_H }}
            >
              <span className="text-[12px] font-medium text-muted">Milestones</span>
              <span className="relative block h-full">
                {milestones.map((m) => (
                  <span
                    key={m.id}
                    className="absolute top-1/2 flex -translate-y-1/2 items-center gap-1 font-mono text-[10.5px] text-muted"
                    style={{ left: `calc(${pct(m.at)} - 5px)` }}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2.5 rotate-45 rounded-[2px] border",
                        m.state === "done"
                          ? "border-success bg-success"
                          : m.state === "active"
                            ? "border-accent bg-accent"
                            : "border-line-strong bg-surface-3",
                      )}
                    />
                    {m.id}
                  </span>
                ))}
              </span>
              <span />
            </li>
            {tasks.map((task) => {
              const s = taskState(task, step);
              return (
                <li
                  key={task.id}
                  className="grid grid-cols-[230px_minmax(0,1fr)_88px] items-center"
                  style={{ height: ROW_H }}
                >
                  <span className="truncate pr-3 text-[12px] text-fg">
                    <span className="font-mono text-[11px] text-subtle">{task.id}</span>{" "}
                    {task.title}
                    {task.dependsOn ? (
                      <span className="sr-only">, depends on {task.dependsOn.join(" and ")}</span>
                    ) : null}
                  </span>
                  <span className="relative block h-full">
                    <span
                      className={cn(
                        "absolute top-[8px] h-3.5 rounded-[5px] transition-colors duration-700",
                        statusBar[s.status],
                      )}
                      style={{
                        left: pct(task.span[0]),
                        width: pct(task.span[1] - task.span[0]),
                      }}
                    />
                  </span>
                  <span className="pl-3 text-[11px] text-muted">{taskStatusLabel[s.status]}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </ScrollRegion>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-line pt-3 text-[12px] text-muted">
        {milestones.map((m) => (
          <li key={m.id} className="flex items-center gap-1.5">
            <span className="font-mono text-[11px] text-subtle">{m.id}</span>
            {m.name}
            <span className="text-subtle">
              · {m.due} · {m.state === "done" ? "reached" : m.state === "active" ? "next" : "ahead"}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12px] text-subtle">
        Thin lines are dependencies: a task starts after the work it depends on. The shaded band is{" "}
        {project.sprint.name}.
      </p>
    </div>
  );
}

/* Activity ------------------------------------------------------------------------------------- */

const noticeIcon: Record<Notice["kind"], typeof Flag> = {
  approval: ShieldAlert,
  review: UserCheck,
  mention: AtSign,
  milestone: Flag,
};

export function ActivityLine({ item }: { item: ActivityItem }) {
  return (
    <>
      <span className="font-medium text-fg">{assigneeName(item.actor)}</span> {item.text}
      {item.ref ? <span className="font-mono text-[11px] text-subtle"> · {item.ref}</span> : null}
    </>
  );
}

export function ActivityView({ step }: { step: number }) {
  const feed = activityAt(step);
  const notices = noticesAt(step);
  return (
    <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        <p className="text-[12px] font-medium text-muted">Activity</p>
        <ol className="mt-3 divide-y divide-line border-y border-line">
          {feed.map((item) => (
            <li key={item.id} className="flex items-start gap-2.5 py-2.5 text-[13px] text-muted">
              <span className="mt-0.5">
                <Avatar who={item.actor} />
              </span>
              <span className="min-w-0 flex-1 leading-snug">
                <ActivityLine item={item} />
              </span>
              <span className="shrink-0 text-[11.5px] text-subtle">{item.time}</span>
            </li>
          ))}
        </ol>
      </div>
      <div>
        <p className="text-[12px] font-medium text-muted">Notifications and approvals</p>
        <ul className="mt-3 grid gap-2">
          {notices.map((n) => {
            const Icon = noticeIcon[n.kind];
            return (
              <li
                key={n.id}
                className={cn(
                  "rounded-lg border bg-surface-1 px-3 py-2.5",
                  n.kind === "approval" ? "border-warning/60" : "border-line",
                )}
              >
                <p
                  className={cn(
                    "flex items-center gap-1.5 font-mono text-[11px] tracking-wide uppercase",
                    n.kind === "approval" ? "text-warning" : "text-subtle",
                  )}
                >
                  <Icon aria-hidden="true" className="size-3" strokeWidth={2} />
                  {n.label}
                </p>
                <p className="mt-1 text-[13px] leading-snug text-fg">{n.text}</p>
                <p className="mt-0.5 text-[12px] text-muted">{n.who}</p>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-[12px] leading-relaxed text-subtle">
          Comments, mentions and approvals stay attached to the task they are about. This preview
          sends nothing.
        </p>
      </div>
    </div>
  );
}

/* Summary -------------------------------------------------------------------------------------- */

const SEGMENTS: TaskStatus[] = ["done", "in_review", "in_progress", "blocked", "todo"];

export function SummaryView({ step }: { step: number }) {
  const summary = summaryAt(step);
  const counts = sprintCounts(step);
  const total = project.sprint.total;
  const reached = milestones.filter((m) => m.state === "done").length;
  return (
    <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <div className="rounded-xl border border-accent-line bg-accent-soft/50 p-5">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
          <Sparkles aria-hidden="true" className="size-3.5 text-accent" strokeWidth={2} />
          <span className="font-medium text-fg">AI summary</span>
          by the {projectSummary.author}
          <span className="text-subtle">· {summary.updated}</span>
        </p>
        <p className="mt-3 text-[17px] leading-snug font-medium text-fg">{summary.headline}</p>
        <ul className="mt-3 space-y-1.5 text-[13.5px] leading-relaxed text-muted">
          {summary.points.map((point) => (
            <li key={point} className="flex gap-2">
              <span aria-hidden="true" className="mt-2 size-1 shrink-0 rounded-full bg-subtle" />
              {point}
            </li>
          ))}
        </ul>
        <p className="mt-4 flex items-start gap-2 text-[13.5px] leading-relaxed text-fg">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
          {summary.next}
        </p>
        <p className="mt-4 border-t border-accent-line pt-3 text-[12px] text-muted">
          {projectSummary.basis}
        </p>
      </div>

      <div>
        <p className="text-[12px] font-medium text-muted">
          {project.sprint.name} progress
          <span className="font-normal text-subtle"> · {project.sprint.range}</span>
        </p>
        <div
          role="img"
          aria-label={`${counts.done} of ${total} tasks done`}
          className="mt-3 flex h-2.5 gap-px overflow-hidden rounded-full bg-surface-3"
        >
          {SEGMENTS.map((status) => (
            <span
              key={status}
              className={cn(
                "h-full transition-[flex-grow] duration-700",
                status === "todo" ? "bg-surface-3" : statusDot[status],
              )}
              style={{ flexGrow: counts[status], flexBasis: 0 }}
            />
          ))}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2.5 text-[13px]">
          {SEGMENTS.map((status) => (
            <div key={status} className="flex items-baseline justify-between gap-2">
              <dt className="flex items-center gap-2 text-muted">
                <span
                  aria-hidden="true"
                  className={cn("size-1.5 rounded-full", statusDot[status])}
                />
                {taskStatusLabel[status]}
              </dt>
              <dd className="font-mono text-fg tabular-nums">{counts[status]}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-5 text-[12px] font-medium text-muted">Milestones</p>
        <p className="mt-1.5 text-[13px] text-muted">
          <span className="font-mono text-fg tabular-nums">
            {reached} of {milestones.length}
          </span>{" "}
          reached. Next: {milestones.find((m) => m.state === "active")?.name},{" "}
          {milestones.find((m) => m.state === "active")?.due}.
        </p>
      </div>
    </div>
  );
}
