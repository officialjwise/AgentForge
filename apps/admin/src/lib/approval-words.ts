import type { Approval, Verdict } from "@/api/approvals";
import { lengthOf, REASON_MIN, refusalOf, TEXT_MAX, type Words } from "./change-words";

/** The words for a request and for what became of it. They say what the API said, never more. */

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

export function textError(verdict: Verdict, text: string): string | undefined {
  const length = lengthOf(text);
  if (verdict === "reject" && length < REASON_MIN)
    return `Write at least ${REASON_MIN} characters. Whoever asked reads them.`;
  if (length > TEXT_MAX) return `Write at most ${TEXT_MAX} characters.`;
  return undefined;
}

const LAPSED: Record<string, string> = {
  request_expired: "The time to decide it is over.",
  requester_left: "Whoever asked can no longer ask for this.",
  target_changed:
    "What it is about has changed since somebody asked. It has to be asked for again.",
};

/** What to say about a decision that was refused or got no answer. */
export const refusal = refusalOf({
  verb: "decide",
  noun: "decision",
  thing: "the request",
  own: ({ code, reason = "" }) => {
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
    return null;
  },
});
