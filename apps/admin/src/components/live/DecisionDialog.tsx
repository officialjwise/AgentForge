"use client";

import { usePathname } from "next/navigation";
import { useId, useState } from "react";
import { Alert, Button, Dialog, TextAreaField, buttonProps } from "@agentforge/ui/react";
import { settleApproval, type Approval, type Verdict } from "@/api/approvals";
import type { Problem } from "@/api/problem";
import { reloadSession, sessionLost } from "@/api/session";
import { oneLine, refusal, textError, unanswered } from "@/lib/approval-words";
import { signInHref } from "@/lib/sign-in";
import { personName } from "./Approvals";
import { Reference } from "./reading";

export const VERDICT: Record<Verdict, { button: string; title: string; effect: string }> = {
  approve: {
    button: "Approve",
    title: "Approve this request?",
    effect: "The change is made right away. The sign-in service finishes a few changes afterwards.",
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
  busy,
  onClose,
  onSend,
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
  /** A decision is on its way. The page knows it too, because Escape can hide this dialog. */
  busy: boolean;
  /** `stale`: the request may not be what the page shows. */
  onClose: (stale: boolean) => void;
  onSend: () => void;
  onDone: (approval: Approval) => void;
  /** Refused, or no answer. The page shows a hidden dialog again. */
  onProblem: () => void;
}) {
  const titleId = useId();
  const pathname = usePathname();
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // An attempt got no answer. It stays so until the request is read again.
  const [unsure, setUnsure] = useState(false);
  const [last, setLast] = useState<{ text: string; key: string } | null>(null);

  const words = VERDICT[verdict];
  const asked = personName(approval.requested_by);
  const refused = problem ? refusal(problem, unsure) : null;
  const confirm = refused ? refused.next === "confirm" : confirmFirst;
  const error = touched ? textError(verdict, text) : undefined;

  function close() {
    // Somebody signed in again, perhaps somebody else. The whole page then belongs to the former
    // session: only a new check gives the person, the roles and the token that counts.
    if (!busy && problem?.code === "auth.csrf_invalid") return reloadSession();
    onClose(!busy && (refused?.next === "read" || refused?.next === "send"));
  }

  async function decide() {
    setTouched(true);
    if (busy || textError(verdict, text)) return;
    const said = oneLine(text);
    const key = last?.text === said ? last.key : crypto.randomUUID();
    setLast({ text: said, key });
    onSend();
    setProblem(null);
    const result = await settleApproval({ id: approval.id, verdict, text: said, key });
    if (result.ok) return onDone(result.data);
    if (sessionLost(result.problem)) return;
    if (unanswered(result.problem)) setUnsure(true);
    setProblem(result.problem);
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
