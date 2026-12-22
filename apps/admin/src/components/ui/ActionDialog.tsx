"use client";

import { Fingerprint, ShieldCheck } from "lucide-react";
import { useCallback, useId, useState, type ReactNode } from "react";
import { Alert, Button, Dialog, SelectField, TextAreaField, TextField } from "@agentforge/ui/react";
import { CLASS_LABEL } from "@/domain/matrix";
import { reasonError } from "@/domain/decide";
import type { Outcome } from "@/preview/runtime";
import { ClassChip, OutcomeAlert, RowRef } from "./kit";

export interface FieldSpec {
  name: string;
  label: string;
  type: "text" | "select" | "number";
  options?: { value: string; label: string }[];
  hint?: string;
  initial?: string;
  mono?: boolean;
  validate?: (value: string, all: Record<string, string>) => string | undefined;
}

export interface ActionRequest {
  title: string;
  cls: string;
  row: number | null;
  summary: ReactNode;
  change?: { field: string; before: string; after: string }[];
  fields?: FieldSpec[];
  /** Defaults to true for every class except routine and read. */
  reasonRequired?: boolean;
  reasonLabel?: string;
  confirmLabel: string;
  destructive?: boolean;
  /** Step-up is required for every W, X, P and A (matrix legend). Defaults to true. */
  stepUp?: boolean;
  run: (reason: string, values: Record<string, string>) => Outcome;
}

type Step = "review" | "stepup" | "done";

/**
 * Every simulated mutation goes through this dialog: impact and old/new values first, a reason
 * where the class needs one, then a simulated step-up (no credential is collected; a virtual
 * authenticator replaces it in 3E-4 tests), then the simulated server response with its audit record.
 */
export function ActionDialog({
  request,
  onClose,
}: {
  request: ActionRequest | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const [step, setStep] = useState<Step>("review");
  const [reason, setReason] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const close = useCallback(() => {
    setStep("review");
    setReason("");
    setValues({});
    setTouched(false);
    setPending(false);
    setOutcome(null);
    onClose();
  }, [onClose]);

  if (!request)
    return (
      <Dialog open={false} onClose={close} titleId={titleId}>
        {null}
      </Dialog>
    );

  const needsReason =
    request.reasonRequired ?? !(request.cls === "routine" || request.cls === "read");
  const fieldValue = (f: FieldSpec) => values[f.name] ?? f.initial ?? "";
  const allValues = Object.fromEntries((request.fields ?? []).map((f) => [f.name, fieldValue(f)]));
  const fieldErrors = Object.fromEntries(
    (request.fields ?? []).map((f) => [f.name, f.validate?.(fieldValue(f), allValues)]),
  );
  const rError = needsReason ? reasonError(reason) : undefined;
  const hasErrors = Boolean(rError) || Object.values(fieldErrors).some(Boolean);

  const toStepUp = () => {
    setTouched(true);
    if (hasErrors) return;
    if (request.stepUp === false) return confirm();
    setStep("stepup");
  };

  function confirm() {
    if (!request) return;
    setPending(true);
    const result = request.run(reason.trim(), allValues);
    setOutcome(result);
    setPending(false);
    setStep("done");
  }

  const actions =
    step === "review" ? (
      <>
        <Button onClick={close}>Cancel</Button>
        <Button variant={request.destructive ? "danger" : "primary"} onClick={toStepUp}>
          Continue
        </Button>
      </>
    ) : step === "stepup" ? (
      <>
        <Button onClick={() => setStep("review")}>Back</Button>
        <Button
          variant={request.destructive ? "danger" : "primary"}
          pending={pending}
          onClick={confirm}
        >
          <Fingerprint size={16} aria-hidden="true" /> {request.confirmLabel}
        </Button>
      </>
    ) : (
      <Button variant="primary" onClick={close}>
        Close
      </Button>
    );

  return (
    <Dialog open onClose={close} titleId={titleId} actions={actions}>
      <div className="stack" style={{ gap: "1rem" }}>
        <div>
          <div className="actions" style={{ marginBottom: "0.5rem" }}>
            <ClassChip cls={request.cls} />
            <RowRef row={request.row} />
            <span className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
              Step {step === "review" ? 1 : step === "stepup" ? 2 : 3} of 3
            </span>
          </div>
          <h2 id={titleId} className="af-panel-title" style={{ fontSize: "var(--af-text-lg)" }}>
            {request.title}
          </h2>
          <p className="muted" style={{ marginTop: "0.25rem" }}>
            {CLASS_LABEL[request.cls] ?? request.cls}
          </p>
        </div>

        {step === "review" ? (
          <>
            <div className="muted">{request.summary}</div>
            {request.change?.length ? (
              <div className="stack" style={{ gap: "0.5rem" }}>
                {request.change.map((c) => (
                  <div key={c.field} className="diff" aria-label={`Change to ${c.field}`}>
                    <div className="diff-before">
                      <p className="diff-label">Before · {c.field}</p>
                      <p className="mono break-anywhere">{c.before}</p>
                    </div>
                    <div className="diff-after">
                      <p className="diff-label">After · {c.field}</p>
                      <p className="mono break-anywhere">{c.after}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {(request.fields ?? []).map((f) =>
              f.type === "select" ? (
                <SelectField
                  key={f.name}
                  label={f.label}
                  hint={f.hint}
                  value={fieldValue(f)}
                  error={touched ? fieldErrors[f.name] : undefined}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                >
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </SelectField>
              ) : (
                <TextField
                  key={f.name}
                  label={f.label}
                  hint={f.hint}
                  mono={f.mono}
                  inputMode={f.type === "number" ? "decimal" : undefined}
                  value={fieldValue(f)}
                  error={touched ? fieldErrors[f.name] : undefined}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                />
              ),
            )}
            {needsReason ? (
              <TextAreaField
                label={request.reasonLabel ?? "Reason"}
                hint="Recorded in the platform audit trail with your role, the class and the target."
                rows={3}
                value={reason}
                error={touched ? rError : undefined}
                onChange={(e) => setReason(e.target.value)}
              />
            ) : null}
            {touched && hasErrors ? (
              <p className="af-sr-only" role="alert">
                Fix the highlighted fields to continue.
              </p>
            ) : null}
          </>
        ) : null}

        {step === "stepup" ? (
          <Alert tone="info" title="Step-up authentication">
            <p>
              Every change, protective action, proposal and approval needs a fresh
              phishing-resistant factor. In this preview the confirmation is simulated: no
              credential, code or key is collected, and nothing leaves the browser.
            </p>
            <p
              style={{
                marginTop: "0.5rem",
                display: "flex",
                gap: "0.375rem",
                alignItems: "center",
              }}
            >
              <ShieldCheck size={15} aria-hidden="true" /> Virtual passkey (preview) for the
              selected persona.
            </p>
          </Alert>
        ) : null}

        {step === "done" ? <OutcomeAlert outcome={outcome} /> : null}
      </div>
    </Dialog>
  );
}

/** Convenience hook: `const dlg = useActionDialog(); dlg.open({...}); return <>{dlg.element}</>` */
export function useActionDialog() {
  const [request, setRequest] = useState<ActionRequest | null>(null);
  const onClose = useCallback(() => setRequest(null), []);
  return { open: setRequest, element: <ActionDialog request={request} onClose={onClose} /> };
}
