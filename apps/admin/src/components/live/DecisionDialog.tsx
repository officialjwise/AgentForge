"use client";

import { usePathname } from "next/navigation";
import { useId, useState } from "react";
import { Alert, Button, Dialog, TextAreaField, buttonProps } from "@agentforge/ui/react";
import { settleApproval, type Approval, type Verdict } from "@/api/approvals";
import type { Problem } from "@/api/problem";
import { sessionLost } from "@/api/session";
import { oneLine, refusal, textError } from "@/lib/approval-words";
import { signInHref } from "@/lib/sign-in";
import { personName } from "./Approvals";
import { Reference } from "./reading";

export const VERDICT: Record<Verdict, { button: string; title: string; effect: string }> = {
  approve: {
    button: "Approve",
    title: "Approve this request?",
    effect: "The change is made at once, or not at all.",
  },
  reject: {
    button: "Reject",
    title: "Reject this request?",
    effect: "Nothing is changed, and the request is closed.",
  },
  cancel: {
    button: "Withdraw",
    title: "Withdraw this request?",
    effect: "Nothing is changed, and the request is closed.",
  },
};

/**
 * One decision about one request. Every opening is a new instance (`key` at the caller), and it
 * stays mounted when it closes, so the focus goes back to the button.
 */
export function DecisionDialog({
  approval,
  verdict,
  confirmFirst,
  minutes,
  open,
  onClose,
  onDone,
  onProblem,
}: {
  approval: Approval;
  verdict: Verdict;
  /** The last second factor was too old when the dialog opened. The API decides in any case. */
  confirmFirst: boolean;
  /** For how many minutes a second factor counts. */
  minutes: number;
  open: boolean;
  /** `stale`: the request may not be what the page shows. */
  onClose: (stale: boolean) => void;
  onDone: (approval: Approval) => void;
  /** Escape hides the dialog even while a decision is on its way. A problem brings it back. */
  onProblem: () => void;
}) {
  const titleId = useId();
  const pathname = usePathname();
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [last, setLast] = useState<{ text: string; key: string } | null>(null);

  const words = VERDICT[verdict];
  const asked = personName(approval.requested_by);
  const refused = problem ? refusal(problem) : null;
  const confirm = refused ? refused.next === "confirm" : confirmFirst;
  const error = touched ? textError(verdict, text) : undefined;

  function close() {
    onClose(!busy && (refused?.next === "read" || refused?.next === "send"));
  }

  async function decide() {
    setTouched(true);
    if (busy || textError(verdict, text)) return;
    const said = oneLine(text);
    const key = last?.text === said ? last.key : crypto.randomUUID();
    setLast({ text: said, key });
    setBusy(true);
    setProblem(null);
    const result = await settleApproval({ id: approval.id, verdict, text: said, key });
    if (result.ok) return onDone(result.data);
    if (sessionLost(result.problem)) return;
    setProblem(result.problem);
    setBusy(false);
    onProblem();
  }

  const over = refused?.next === "read";
  return (
    <Dialog
      open={open}
      onClose={close}
      titleId={titleId}
      actions={
        open ? (
          <>
            <Button onClick={close} disabled={busy}>
              {over ? "Read it again" : "Cancel"}
            </Button>
            {over ? null : (
              <Button
                variant={verdict === "approve" ? "primary" : "danger"}
                pending={busy}
                onClick={() => void decide()}
              >
                {refused?.next === "send" ? "Send it again" : words.button}
              </Button>
            )}
          </>
        ) : null
      }
    >
      {open ? (
        <div className="stack live-dialog">
          <h2 id={titleId} className="af-panel-title">
            {words.title}
          </h2>
          <div className="muted">
            <p className="break-anywhere">
              <strong>{approval.title}</strong>: {approval.target.label ?? approval.target.id}
            </p>
            <p>{words.effect}</p>
          </div>
          {refused && !confirm ? (
            <Alert tone="warning" title={refused.title}>
              <p>{refused.body}</p>
              {problem ? <Reference problem={problem} /> : null}
            </Alert>
          ) : null}
          {confirm ? (
            <Alert
              tone={refused ? "warning" : "info"}
              title={refused?.title ?? "Use your second factor first"}
              actions={
                <a href={signInHref(pathname)} {...buttonProps({ size: "sm" })}>
                  Confirm it is you
                </a>
              }
            >
              <p>
                {refused ? `${refused.body} ` : null}A decision needs a second factor from the last{" "}
                {minutes} minutes. The sign-in page leads back here. What you write below is not
                kept.
              </p>
              {problem ? <Reference problem={problem} /> : null}
            </Alert>
          ) : null}
          {over ? null : (
            <TextAreaField
              label={verdict === "reject" ? "Reason" : "Comment (optional)"}
              hint={`${asked} can read it, and it stays in the audit trail. No secrets and no customer content.`}
              rows={3}
              value={text}
              error={error}
              readOnly={busy}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
