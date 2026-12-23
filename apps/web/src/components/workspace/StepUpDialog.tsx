"use client";

import { KeyRound, LogIn } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button, Dialog } from "@agentforge/ui/react";
import { useStore } from "@/preview/store";

/**
 * State S1. A 401 `auth.step_up_required` asks either for a second factor from the last 15 minutes
 * (`acr=mfa`, the rule `mfa_fresh_15m`) or, with reason `sign_in_again`, for a fresh sign-in
 * (`prompt=login`). The person confirms at the identity provider and comes back, and the same
 * request is sent again with its Idempotency-Key. In this preview the step-up is simulated and says so.
 */
export type StepUpKind = "mfa" | "sign_in_again";

function StepUpText({ kind, action }: { kind: StepUpKind; action: string }) {
  return (
    <div className="dialog-content" role="status">
      <p>
        {kind === "mfa"
          ? `${action} needs a second factor from the last 15 minutes.`
          : `${action} needs a fresh sign-in.`}{" "}
        You confirm it at the sign-in page and come back here; the request is then sent once more.
        Nothing has changed yet.
      </p>
      <p className="text-xs muted">
        Simulated in this preview: no sign-in page opens and nothing is sent to an identity
        provider.
      </p>
    </div>
  );
}

function StepUpButton({ kind, onClick }: { kind: StepUpKind; onClick: () => void }) {
  return (
    <Button variant="primary" onClick={onClick}>
      {kind === "mfa" ? (
        <>
          <KeyRound size={14} aria-hidden="true" /> Confirm with your second factor
        </>
      ) : (
        <>
          <LogIn size={14} aria-hidden="true" /> Sign in again
        </>
      )}
    </Button>
  );
}

function useFreshness() {
  const store = useStore();
  return {
    fresh: (kind: StepUpKind) => (kind === "mfa" ? store.secondFactorFresh() : store.signInFresh()),
    confirm: (kind: StepUpKind) =>
      kind === "mfa" ? store.confirmSecondFactor() : store.confirmSignInAgain(),
  };
}

/**
 * A confirmation that states the consequences first, then the step-up when it is needed, before
 * anything changes.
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
  kind = "mfa",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** Runs once the step-up is fresh; returns false to keep the dialog open (a refusal shown inside). */
  onConfirm: () => boolean | void;
  danger?: boolean;
  confirmDisabled?: boolean;
  /** What needs the step-up, in a phrase: "Turning this workspace into an organization". */
  action: string;
  kind?: StepUpKind;
}) {
  const { fresh, confirm } = useFreshness();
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
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          {stage === "confirm" ? (
            <Button
              variant={danger ? "danger" : "primary"}
              disabled={confirmDisabled}
              onClick={() => (fresh(kind) ? run() : setStage("step-up"))}
            >
              {confirmLabel}
            </Button>
          ) : (
            <StepUpButton
              kind={kind}
              onClick={() => {
                confirm(kind);
                run();
              }}
            />
          )}
        </>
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
          <StepUpText kind={kind} action={action} />
        </>
      )}
    </Dialog>
  );
}

/**
 * The step-up alone, for an action whose own confirmation is already on the page: `guard(run)` runs
 * at once when the step-up is fresh, otherwise asks first. Render `dialog` once.
 */
export function useStepUp(kind: StepUpKind, action: string) {
  const { fresh, confirm } = useFreshness();
  const id = useId();
  const [pending, setPending] = useState<(() => void) | null>(null);
  const guard = (run: () => void) => {
    if (fresh(kind)) run();
    else setPending(() => run);
  };
  const dialog = (
    <Dialog
      open={pending !== null}
      onClose={() => setPending(null)}
      titleId={id}
      actions={
        <>
          <Button variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Button>
          <StepUpButton
            kind={kind}
            onClick={() => {
              confirm(kind);
              pending?.();
              setPending(null);
            }}
          />
        </>
      }
    >
      <h2 id={id} className="af-panel-title">
        Confirm it’s you
      </h2>
      <StepUpText kind={kind} action={action} />
    </Dialog>
  );
  return { guard, dialog };
}
