import type { Review, ReviewResult } from "@/api/reviews";
import { lengthOf, REASON_MIN, refusalOf, TEXT_MAX, type Words } from "./change-words";

/** The words for what somebody else looks at afterwards. They say what the API said, never more. */

const ACTION: Record<string, string> = {
  "organization.suspend": "Suspend an organization",
  "organization.reinstate": "Reinstate an organization",
  "user.disable": "Disable a customer's account",
  "user.reinstate": "Enable a customer's account again",
  "user.sessions.revoke": "End every session of a customer",
  "user.mfa.reset": "Remove every way in which a customer signs in",
  "staff.appoint": "Give a member of staff a role",
  "staff.elevate": "Give a member of staff a role with more power",
  "staff.reinstate": "Reinstate a member of staff",
  "staff.reinstate.elevated": "Reinstate a member of staff with more power",
  "staff.suspend": "Suspend a member of staff",
  "staff.sessions.revoke": "End every session of a member of staff",
  "staff.grant.revoke": "Take a role away",
  "staff.authenticators.reset": "Remove the password and every authenticator of a member of staff",
  "support.access.end": "End a support access",
  "support.access.emergency": "Emergency access to a customer's content",
  "policy.tighten": "Make a setting stricter",
  "policy.broaden": "Make a setting less strict",
  "flag.change": "Change a feature switch",
  "flag.sensitive.change": "Change a sensitive feature switch",
  "maintenance.start": "Start maintenance",
  "maintenance.end": "End maintenance",
  "notice.publish": "Publish an announcement",
  "notice.withdraw": "Withdraw an announcement",
  "data_request.open": "Accept a customer's request about their data",
  "audit.export": "Export a part of the platform's audit trail",
  "recovery.cancel": "Stop a recovery",
  "bootstrap.complete": "First set-up of the platform",
  "recovery.complete": "Recovery of the platform",
};

/** An action that this console does not know yet is shown as the API wrote it. */
export const actionWords = (action: string) =>
  Object.hasOwn(ACTION, action) ? ACTION[action]! : action.replace(/[._]/g, " ");

const KIND: Record<Review["kind"], string> = {
  protective_action: "Done at once",
  single_operator: "One person alone",
  emergency_access: "Emergency access",
  legal_delay: "Customer told later",
  exception: "Exception",
  recovery: "Recovery",
};

/** Why somebody has to look at it. */
export const kindWords = (kind: string) =>
  Object.hasOwn(KIND, kind) ? KIND[kind as Review["kind"]] : kind.replace(/_/g, " ");

export const RESULTS = ["in_order", "follow_up"] as const satisfies readonly ReviewResult[];

const RESULT: Record<ReviewResult, { label: string; tone: "success" | "warning" }> = {
  in_order: { label: "In order", tone: "success" },
  follow_up: { label: "Something remains to be done", tone: "warning" },
};

export const resultWords = (
  result: string,
): { label: string; tone: "success" | "warning" | "neutral" } =>
  Object.hasOwn(RESULT, result)
    ? RESULT[result as ReviewResult]
    : { label: result.replace(/_/g, " "), tone: "neutral" };

/** What the API's answer to a review means. It names what was reviewed: the page may show others. */
export const reviewed = ({
  action,
  result,
}: Pick<Review, "action" | "result">): Words & { tone: "success" | "info" } => {
  const title = `Reviewed: ${actionWords(action)}`;
  if (result === "in_order") return { tone: "success", title, body: "It is recorded as in order." };
  if (result === "follow_up")
    return {
      tone: "info",
      title,
      body: "Something remains to be done. Your note is recorded, but it starts nothing by itself: somebody has to do what it says.",
    };
  return {
    tone: "info",
    title,
    body: "The API recorded a result that this console does not know.",
  };
};

export function noteError(note: string): string | undefined {
  const length = lengthOf(note);
  if (length < REASON_MIN) return `Write at least ${REASON_MIN} characters.`;
  if (length > TEXT_MAX) return `Write at most ${TEXT_MAX} characters.`;
  return undefined;
}

/** What to say about a review that was refused or got no answer. */
export const refusal = refusalOf({
  verb: "review",
  noun: "review",
  thing: "the list",
  own: ({ code }) => {
    if (code === "resource.conflict")
      return {
        next: "read",
        title: "It has already been reviewed",
        // It can be the person's own: an earlier attempt that got no answer.
        body: "Who reviewed it, and with what result, is under Reviewed.",
      };
    if (code === "policy.separation_of_duties")
      return {
        next: "read",
        title: "Somebody else has to review it",
        body: "You did this yourself. Nothing has changed.",
      };
    return null;
  },
});
