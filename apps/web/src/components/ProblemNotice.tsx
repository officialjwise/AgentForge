"use client";

import type { ReactNode } from "react";
import { Alert, type AlertTone } from "@agentforge/ui/react";
import type { ProblemState, ProblemView } from "@/lib/problems";

const TONES: Record<ProblemState, AlertTone> = {
  fields: "danger",
  sign_in: "warning",
  step_up: "info",
  reload: "warning",
  suspended: "danger",
  limit: "warning",
  wait: "info",
  unavailable: "warning",
  refused: "danger",
  not_found: "warning",
  conflict: "warning",
  approval: "info",
  fault: "danger",
};

/**
 * Draws a refusal mapped by `describeProblem` (state S7): its words, what can be done next and the
 * reference that lets support find the request. The actions come from the screen, because only the
 * screen knows where "reload" or "sign in" leads; this never offers a retry the server rules out.
 */
export function ProblemNotice({
  view,
  actions,
  retry,
}: {
  view: ProblemView;
  /** The next step for this state: a sign-in link, a reload button, a link to the plan. */
  actions?: ReactNode;
  /** A retry, shown only when the server says retrying later may work. */
  retry?: ReactNode;
}) {
  const next = (
    <>
      {actions}
      {view.retryLater ? retry : null}
    </>
  );
  return (
    <Alert
      tone={TONES[view.state]}
      title={view.title}
      actions={actions || (view.retryLater && retry) ? next : undefined}
    >
      <p style={{ margin: 0 }}>
        {view.message}
        {view.retryAfter ? ` You can try again in ${view.retryAfter} seconds.` : ""}
      </p>
      {view.reference ? (
        <p className="text-xs muted" style={{ margin: "var(--af-space-1) 0 0" }}>
          Reference <span className="af-mono">{view.reference}</span>
        </p>
      ) : null}
    </Alert>
  );
}
