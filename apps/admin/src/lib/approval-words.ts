import type { Approval, Verdict } from "@/api/approvals";
import type { Problem } from "@/api/problem";

/** The words for a request and for what became of it. They say what the API said, never more. */

export interface Words {
  title: string;
  body: string;
}

type Tone = "neutral" | "success" | "warning" | "danger" | "info";

const STATE: Record<Approval["state"], { label: string; tone: Tone }> = {
  proposed: { label: "Waiting for a decision", tone: "warning" },
  cooling_off: { label: "Held back", tone: "warning" },
  approved: { label: "Approved, not finished", tone: "info" },
  executed: { label: "Done", tone: "success" },
  cancelled: { label: "Withdrawn", tone: "neutral" },
  rejected: { label: "Rejected", tone: "danger" },
  expired: { label: "Out of time", tone: "neutral" },
  refused_no_independent_approver: { label: "Refused", tone: "danger" },
};

/** A state that this console does not know yet is shown as the API wrote it. */
export const stateWords = (state: string): { label: string; tone: Tone } =>
  Object.hasOwn(STATE, state)
    ? STATE[state as Approval["state"]]
    : { label: state.replace(/_/g, " "), tone: "neutral" };

export const isOpen = (a: Pick<Approval, "state">) =>
  a.state === "proposed" || a.state === "cooling_off";

const CLOSED: Record<string, string> = {
  expired: "Nobody decided it in time.",
  request_expired: "Nobody decided it in time.",
  requester_left: "Whoever asked can no longer ask for this.",
  target_changed: "What it is about has changed since somebody asked.",
  no_independent_approver: "Nobody else could approve it.",
  owner_decision_pending: "The owner of the platform no longer lets anybody do this alone.",
};

/** Why a request was closed without a person's decision. An unknown reason is shown as it is. */
export const closedBecause = (reason: string) => CLOSED[reason] ?? reason.replace(/_/g, " ");

/** What the API's answer to a decision means. */
export function outcome(a: Pick<Approval, "state">): Words & { tone: "success" | "info" } {
  switch (a.state) {
    case "executed":
      return { tone: "success", title: "Approved", body: "The change has been made." };
    case "approved":
      return {
        tone: "info",
        title: "Approved, but not finished",
        body: "The last step happens at the sign-in service, usually within seconds. A second invitation can wait for some hours, until the first one is over. Read the request again to see whether it is done. If another change stays like this, its last step failed, and the same can be asked for again.",
      };
    case "rejected":
      return { tone: "success", title: "Rejected", body: "Nothing was changed." };
    case "cancelled":
      return { tone: "success", title: "Withdrawn", body: "Nothing was changed." };
    default:
      return {
        tone: "info",
        title: stateWords(a.state).label,
        body: "This is what the API answered.",
      };
  }
}

export const TEXT_MAX = 500;
export const REASON_MIN = 12;

/** One line: the API takes no line break and no other control character. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function textError(verdict: Verdict, text: string): string | undefined {
  const length = [...oneLine(text)].length;
  if (verdict === "reject" && length < REASON_MIN)
    return `Write at least ${REASON_MIN} characters. Whoever asked reads them.`;
  if (length > TEXT_MAX) return `Write at most ${TEXT_MAX} characters.`;
  return undefined;
}

/**
 * - `confirm`: the person has to use the second factor again;
 * - `send`: the same decision may be sent again, and counts once;
 * - `edit`: the text has to change;
 * - `read`: only reading the request again shows where it stands.
 */
export type Next = "confirm" | "send" | "edit" | "read";

const LAPSED: Record<string, string> = {
  request_expired: "The time to decide it is over.",
  requester_left: "Whoever asked can no longer ask for this.",
  target_changed:
    "What it is about has changed since somebody asked. It has to be asked for again.",
};

/** The API may have made the decision, or may still be making it. Only its answer is missing. */
export const unanswered = ({ status, code }: Problem) =>
  status === 0 || status >= 500 || code === "idempotency.in_progress";

/**
 * What to say about a decision that was refused or got no answer. `unsure`: an earlier attempt got
 * no answer. A later refusal then says nothing about that one, which may already count.
 */
export function refusal(problem: Problem, unsure: boolean): Words & { next: Next } {
  if (unsure && !unanswered(problem))
    return {
      next: "read",
      title: "Your first attempt is not confirmed",
      body: "The console cannot tell whether your first attempt counts. Read the request again.",
    };
  return refused(problem);
}

/** Decided by `code` and `reason` only. */
function refused(problem: Problem): Words & { next: Next } {
  const { code, reason = "", status } = problem;
  if (code === "auth.step_up_required")
    return {
      next: "confirm",
      title: "Confirm it is you",
      body: "Nothing has changed. Your last second factor is too old for a decision.",
    };
  if (code === "auth.csrf_invalid")
    return {
      next: "read",
      title: "Somebody signed in again in this browser",
      body: "Nothing has changed. Read the request again. The console then also checks who is signed in.",
    };
  if (code === "idempotency.in_progress")
    return {
      next: "send",
      title: "Your decision is still being worked on",
      body: "Wait a moment, then send it again. It counts once.",
    };
  if (code === "resource.conflict")
    return {
      next: "read",
      title: "It has already been decided",
      body: "Read the request again to see by whom, and what became of it.",
    };
  if (code === "approval.invalid")
    return {
      next: "read",
      title: "It can no longer be approved",
      body: `${LAPSED[reason] ?? "The administration API closed the request."} Nothing has changed.`,
    };
  if (code === "policy.separation_of_duties")
    return {
      next: "read",
      title: "Somebody else has to decide",
      body: "You asked for this yourself. Nothing has changed.",
    };
  if (code === "policy.self_elevation")
    return {
      next: "read",
      title: "Somebody else has to decide",
      body: "This would give something to you. Nothing has changed.",
    };
  if (code === "request.validation_failed")
    return {
      next: "edit",
      title: "The API did not accept the text",
      body: "Nothing has changed. Write it without special characters, then send it again.",
    };
  if (status === 429)
    return {
      next: "send",
      title: "Too many requests",
      body: `Nothing has changed. Wait${
        problem.retryAfter ? ` ${problem.retryAfter} seconds` : " a moment"
      }, then send it again.`,
    };
  if (status === 0 || status >= 500)
    return {
      next: "send",
      title: "No confirmation arrived",
      body: "The console cannot tell whether your decision counts. You can send it again: it counts once. Or close this and read the request again.",
    };
  if (status === 403)
    return {
      next: "read",
      title: "You may not decide this",
      body: "The administration API refused it. Nothing has changed.",
    };
  return {
    next: "read",
    title: "Your decision was not accepted",
    body: "Read the request again to see where it stands.",
  };
}
