"use client";

import { useState } from "react";
import { TextAreaField } from "@agentforge/ui/react";
import { settleApproval, type Approval, type Verdict } from "@/api/approvals";
import { refusal, textError } from "@/lib/approval-words";
import { oneLine } from "@/lib/change-words";
import { personName } from "./Approvals";
import { SendDialog, type Sending } from "./SendDialog";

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

/** One decision about one request. */
export function DecisionDialog({
  approval,
  verdict,
  ...sending
}: Sending<Approval> & { approval: Approval; verdict: Verdict }) {
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const words = VERDICT[verdict];
  const said = oneLine(text);
  return (
    <SendDialog
      {...sending}
      title={words.title}
      about={
        <>
          <p className="break-anywhere">
            <strong>{approval.title}</strong>: {approval.target.label ?? approval.target.id}
          </p>
          <p>{words.effect}</p>
        </>
      }
      button={words.button}
      variant={verdict === "approve" ? "primary" : "danger"}
      noun="decision"
      refusal={refusal}
      check={() => {
        setTouched(true);
        return textError(verdict, text) ? null : said;
      }}
      send={(key) => settleApproval({ id: approval.id, verdict, text: said, key })}
    >
      <TextAreaField
        label={verdict === "reject" ? "Reason" : "Comment (optional)"}
        hint={`${personName(approval.requested_by)} can read it, and it stays in the audit trail. No secrets and no customer content.`}
        rows={3}
        value={text}
        error={touched ? textError(verdict, text) : undefined}
        readOnly={sending.busy}
        onChange={(e) => setText(e.target.value)}
      />
    </SendDialog>
  );
}
