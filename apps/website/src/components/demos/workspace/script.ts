import {
  activity,
  project,
  projectSummary,
  tasks,
  type ActivityItem,
  type Task,
  type TaskStatus,
} from "@/content/story";

/**
 * The scripted story of the project workspace demo. The complete state is the data in
 * story.ts; the earlier steps undo a few of its facts so the demo can show them happening:
 *
 *   step 1  the Engineer agent opens a pull request and STK-31 moves to review
 *   step 2  Marco Ruiz requests a change on that pull request
 *   step 3  the staging migration (STK-34) is blocked on an approval; Dana Okafor asks about dates
 *   step 4  the Coordinator agent refreshes the project summary
 */
export const BEATS = [1600, 4600, 7600, 10_400] as const;
export const STORY_END = 13_000;
export const FINAL_STEP = BEATS.length;

export function stepAt(t: number): number {
  return BEATS.filter((at) => t >= at).length;
}

export interface TaskState {
  status: TaskStatus;
  link: string | undefined;
  blocker: string | undefined;
  /** A review note shown on the card. */
  note: string | undefined;
}

export function taskState(task: Task, step: number): TaskState {
  const final: TaskState = {
    status: task.status,
    link: task.link,
    blocker: task.blocker,
    note: undefined,
  };
  if (task.id === "STK-31") {
    if (step < 1) return { ...final, status: "in_progress", link: undefined };
    if (step >= 2) return { ...final, note: "Change requested by Marco Ruiz" };
  }
  if (task.id === "STK-34" && step < 3) return { ...final, status: "todo", blocker: undefined };
  return final;
}

/** The step at which an activity item appears. Items not listed are there from the start. */
const APPEARS: Record<string, number> = { "act-4": 1, "act-5": 2, "act-6": 3, "act-7": 3 };

/** Newest first, like the feed in story.ts. */
export function activityAt(step: number): ActivityItem[] {
  return activity.filter((a) => (APPEARS[a.id] ?? 0) <= step);
}

/** Tasks in the sprint that were finished before the ones listed here. */
export const earlierDone = project.sprint.done - tasks.filter((t) => t.status === "done").length;

/** Sprint totals by status. The backlog item is outside the sprint and is not counted. */
export function sprintCounts(step: number): Record<TaskStatus, number> {
  const counts: Record<TaskStatus, number> = {
    backlog: 0,
    todo: 0,
    in_progress: 0,
    in_review: 0,
    blocked: 0,
    done: earlierDone,
  };
  for (const task of tasks) counts[taskState(task, step).status] += 1;
  return counts;
}

export interface Notice {
  id: string;
  kind: "approval" | "review" | "mention" | "milestone";
  label: string;
  text: string;
  /** Who has to act, or who it is for. */
  who: string;
  since: number;
}

const NOTICES: Notice[] = [
  {
    id: "n-approval",
    kind: "approval",
    label: "Approval needed",
    text: "Run the reservations migration in staging (STK-34)",
    who: "Waiting for Kofi Mensah",
    since: 3,
  },
  {
    id: "n-mention",
    kind: "mention",
    label: "Mention",
    text: "Dana Okafor asked: can we still reach the staging date?",
    who: "For Kofi Mensah",
    since: 3,
  },
  {
    id: "n-review",
    kind: "review",
    label: "Review requested",
    text: "PR #214, reserve stock with a row lock and a TTL (STK-31)",
    who: "For Marco Ruiz",
    since: 1,
  },
  {
    id: "n-milestone",
    kind: "milestone",
    label: "Milestone reached",
    text: "Design approved (M2)",
    who: "For the whole team",
    since: 0,
  },
];

export function noticesAt(step: number): Notice[] {
  return NOTICES.filter((n) => n.since <= step);
}

export interface SummaryState {
  updated: string;
  headline: string;
  points: readonly string[];
  next: string;
}

/** The summary is refreshed at the last step; before that the previous one is on screen. */
export function summaryAt(step: number): SummaryState {
  if (step >= FINAL_STEP) {
    return {
      updated: "Updated just now",
      headline: projectSummary.headline,
      points: projectSummary.points,
      next: projectSummary.next,
    };
  }
  return {
    updated: "Updated 1 h ago",
    headline: projectSummary.headline,
    points: [
      `${project.sprint.done} of ${project.sprint.total} tasks are done; 3 are in progress.`,
      "No blockers.",
      projectSummary.points[2],
    ],
    next: "Suggested next step: none. Work is moving.",
  };
}
