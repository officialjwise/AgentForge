"use client";

import { Lock } from "lucide-react";
import { useCallback, useId, useState, type ReactNode } from "react";
import { Button, Dialog, type ButtonProps } from "@agentforge/ui/react";
import type { Decision } from "@/domain/decide";
import type { Outcome } from "@/preview/runtime";
import { OutcomeAlert, UnavailableReason } from "./kit";

/**
 * A control for an action the persona may or may not hold. When the simulated decision allows it,
 * it behaves as a normal button. When it does not, the button stays visible and working: it shows
 * the reason inline, and activating it records the refused attempt (as the real API would) and
 * shows the simulated refusal. Hiding a control is never treated as the security control.
 */
export function GuardedButton({
  decision,
  onAllowed,
  attempt,
  children,
  variant = "secondary",
  size = "sm",
  showReason = true,
  ...rest
}: {
  decision: Decision;
  onAllowed: () => void;
  /** Records the refused attempt and returns the simulated outcome. */
  attempt: () => Outcome;
  children: ReactNode;
  showReason?: boolean;
} & Omit<ButtonProps, "onClick" | "children">) {
  const reasonId = useId();
  const titleId = useId();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const close = useCallback(() => setOutcome(null), []);
  if (decision.ok) {
    return (
      <Button variant={variant} size={size} onClick={onAllowed} {...rest}>
        {children}
      </Button>
    );
  }
  return (
    <span
      style={{
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "flex-start",
        maxWidth: "100%",
      }}
    >
      <Button
        variant="secondary"
        size={size}
        aria-describedby={showReason ? reasonId : undefined}
        data-restricted="true"
        onClick={() => setOutcome(attempt())}
        {...rest}
      >
        <Lock size={14} aria-hidden="true" /> {children}
      </Button>
      {showReason ? <UnavailableReason id={reasonId}>{decision.message}</UnavailableReason> : null}
      <Dialog
        open={outcome !== null}
        onClose={close}
        titleId={titleId}
        actions={
          <Button variant="primary" onClick={close}>
            Close
          </Button>
        }
      >
        <h2 id={titleId} className="af-panel-title" style={{ marginBottom: "0.75rem" }}>
          Action refused
        </h2>
        <OutcomeAlert outcome={outcome} />
      </Dialog>
    </span>
  );
}
