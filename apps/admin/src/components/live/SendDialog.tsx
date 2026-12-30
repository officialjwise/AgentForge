"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Dialog, buttonProps } from "@agentforge/ui/react";
import type { Result } from "@/api/client";
import type { Problem } from "@/api/problem";
import { reloadSession, sessionLost } from "@/api/session";
import { unanswered, type Refusal, type Words } from "@/lib/change-words";
import { signInHref } from "@/lib/sign-in";
import { Reference } from "./reading";

/** What the page and the dialog tell each other. The page owns whether it is open. */
export interface Sending<T> {
  /** The last second factor was too old when the dialog opened. The API decides in any case. */
  confirmFirst: boolean;
  /** For how many minutes a second factor counts. */
  minutes: number;
  open: boolean;
  /** Something is on its way. The page knows it too, because Escape can hide this dialog. */
  busy: boolean;
  /** `stale`: things may not be as the page shows them. */
  onClose: (stale: boolean) => void;
  onSend: () => void;
  onDone: (answer: T) => void;
  /** Refused, or no answer. The page shows a hidden dialog again. */
  onProblem: () => void;
}

/**
 * Sends one change. One press sends one request, and nothing is repeated by itself. Every opening
 * is a new instance (`key` at the caller), and it stays mounted when it closes, so the focus goes
 * back to the button.
 */
export function SendDialog<T>({
  title,
  about,
  effect,
  button,
  variant,
  noun,
  readAgain = "Read it again",
  refusal,
  check,
  send,
  children,
  confirmFirst,
  minutes,
  open,
  busy,
  onClose,
  onSend,
  onDone,
  onProblem,
}: Sending<T> & {
  title: string;
  /** What it is about. */
  about: ReactNode;
  /** What the button does. */
  effect: string;
  button: string;
  variant: "primary" | "danger";
  /** "A … needs a second factor". */
  noun: string;
  readAgain?: string;
  refusal: (problem: Problem, unsure: boolean) => Refusal;
  /** What would be sent, as one text, or null when something is missing. The page then says what. */
  check: () => string | null;
  /** The same text has the same key, so the API counts it once. */
  send: (key: string) => Promise<Result<T>>;
  /** The fields. */
  children: ReactNode;
}) {
  const titleId = useId();
  const pathname = usePathname();
  const [problem, setProblem] = useState<Problem | null>(null);
  // An attempt got no answer. It stays so until the page is read again.
  const [unsure, setUnsure] = useState(false);
  const [last, setLast] = useState<{ said: string; key: string } | null>(null);

  const refused = problem ? refusal(problem, unsure) : null;
  const confirm = refused ? refused.next === "confirm" : confirmFirst;

  function close() {
    // The browser reports every close, also the one this console asked for: it counts once.
    if (!open) return;
    // Somebody signed in again, perhaps somebody else. The whole page then belongs to the former
    // session: only a new check gives the person, the roles and the token that counts.
    if (!busy && problem?.code === "auth.csrf_invalid") return reloadSession();
    onClose(!busy && (refused?.next === "read" || refused?.next === "send"));
  }

  async function submit() {
    const said = check();
    if (busy || said === null) return;
    const key = last?.said === said ? last.key : crypto.randomUUID();
    setLast({ said, key });
    onSend();
    setProblem(null);
    const result = await send(key);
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
              {over ? readAgain : "Cancel"}
            </Button>
            {over ? null : (
              <Button variant={variant} pending={busy} onClick={() => void submit()}>
                {refused?.next === "send" ? "Send it again" : button}
              </Button>
            )}
          </>
        ) : null
      }
    >
      {open ? (
        <div className="stack live-dialog">
          <h2 id={titleId} className="af-panel-title">
            {title}
          </h2>
          <div className="muted">
            {about}
            {/* After a failed attempt it could be read as what has happened. */}
            {problem || unsure ? null : <p>{effect}</p>}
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
                {refused ? `${refused.body} ` : null}A {noun} needs a second factor from the last{" "}
                {minutes} minutes. The sign-in page leads back here. What you write below is not
                kept.
              </p>
              {problem ? <Reference problem={problem} /> : null}
            </Alert>
          ) : null}
          {over ? null : children}
        </div>
      ) : null}
    </Dialog>
  );
}

/** What the API answered. It takes the focus, because the button is gone. */
export function Answered({ tone, title, body }: Words & { tone: "success" | "info" }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div ref={box} tabIndex={-1}>
      <Alert tone={tone} title={title}>
        {body}
      </Alert>
    </div>
  );
}
