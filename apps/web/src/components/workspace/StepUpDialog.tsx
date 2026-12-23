"use client";

import { KeyRound } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button, Dialog } from "@agentforge/ui/react";
import { useStore } from "@/preview/store";

/**
 * A confirmation that states the consequences first, then, when the action's rule asks for a recent
 * second factor (`mfa_fresh_15m`), the step-up (state S1) before anything changes. In the product a
 * 401 `auth.step_up_required` sends the person to the identity provider and the same request is sent
 * again with its Idempotency-Key; in this preview the step-up is simulated and says so.
 */
export function StepUpDialog({
  open,
  onClose,
  title,
  children,
  confirmLabel,
  onConfirm,
  danger,
  confirmDisabled,
  action,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** Runs once the second factor is recent; returns false to keep the dialog open (a refusal shown inside). */
  onConfirm: () => boolean | void;
  danger?: boolean;
  confirmDisabled?: boolean;
  /** What needs the second factor, in a phrase: "Turning this workspace into an organization". */
  action: string;
}) {
  const store = useStore();
  const id = useId();
  const [stage, setStage] = useState<"confirm" | "step-up">("confirm");
  const close = () => {
    setStage("confirm");
    onClose();
  };
  const run = () => {
    if (onConfirm() !== false) close();
    else setStage("confirm");
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      titleId={id}
      actions={
        stage === "confirm" ? (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              variant={danger ? "danger" : "primary"}
              disabled={confirmDisabled}
              onClick={() => (store.secondFactorFresh() ? run() : setStage("step-up"))}
            >
              {confirmLabel}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                store.confirmSecondFactor();
                run();
              }}
            >
              <KeyRound size={14} aria-hidden="true" /> Confirm with your second factor
            </Button>
          </>
        )
      }
    >
      {stage === "confirm" ? (
        <>
          <h2 id={id} className="af-panel-title">
            {title}
          </h2>
          <div className="dialog-content">{children}</div>
        </>
      ) : (
        <>
          <h2 id={id} className="af-panel-title">
            Confirm it’s you
          </h2>
          <div className="dialog-content" role="status">
            <p>
              {action} needs a second factor from the last 15 minutes. You confirm it at the sign-in
              page and come back here; the request is then sent once more. Nothing has changed yet.
            </p>
            <p className="text-xs muted">
              Simulated in this preview: no sign-in page opens and nothing is sent to an identity
              provider.
            </p>
          </div>
        </>
      )}
    </Dialog>
  );
}
