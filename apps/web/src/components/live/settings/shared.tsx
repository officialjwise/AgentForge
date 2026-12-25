"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Alert, Button } from "@agentforge/ui/react";
import { answerInvitation, type Organization } from "@/api/account";
import { signInHref, type Session } from "@/api/auth";
import { apiClient, newIdempotencyKey, type ApiResult } from "@/api/client";
import { ProblemNotice } from "@/components/ProblemNotice";
import { ACCOUNT_ACTIONS, accountActionResult, type AccountAction } from "@/lib/account-actions";
import { describeProblem, type Problem } from "@/lib/problems";
import { withReturn } from "@/lib/return-path";

/**
 * What the live Settings panels share: the signed-in session, loading a read, showing a refusal the
 * way the API means it, and the account changes that happen at the identity provider.
 */

const SessionContext = createContext<Session | null>(null);

export function LiveSessionProvider({
  session,
  children,
}: {
  session: Session;
  children: ReactNode;
}) {
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

/** The session the live root read. Only inside the signed-in root. */
export function useLiveSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useLiveSession must be used inside LiveSessionProvider");
  return session;
}

/**
 * This page's address to come back to after the identity provider: the path and the open Settings
 * location, without a previous `action` result.
 */
export function useReturnHere(): string {
  const pathname = usePathname();
  const search = useSearchParams();
  const q = new URLSearchParams(search.toString());
  q.delete("action");
  q.delete("action_status");
  const qs = q.toString();
  return `${pathname}${qs ? `?${qs}` : ""}`;
}

export type Loaded<T> =
  | { state: "loading" }
  | { state: "done"; data: T }
  | { state: "failed"; problem: Problem; retryAfter?: number };

/** Runs one read when the panel opens, and again on `reload`. Nothing is cached between reads. */
export function useRead<T>(read: () => Promise<ApiResult<T>>): [Loaded<T>, () => void] {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [reader] = useState(() => read);
  useEffect(() => {
    let live = true;
    reader().then((result) => {
      if (!live) return;
      setLoaded(
        result.ok
          ? { state: "done", data: result.data }
          : { state: "failed", problem: result.problem, retryAfter: result.retryAfter },
      );
    });
    return () => {
      live = false;
    };
  }, [reader, attempt]);
  const reload = () => {
    setLoaded({ state: "loading" });
    setAttempt((n) => n + 1);
  };
  return [loaded, reload];
}

export function Loading({ what }: { what: string }) {
  return (
    <p className="sd-empty" role="status">
      Loading {what}…
    </p>
  );
}

/**
 * A refusal, as the API means it (src/lib/problems.ts). An ended session opens the session-expired
 * page, keeping this address. A step-up offers the sign-in that the server asks for; the person then
 * sends the same change again. Anything else is the usual notice, with a retry only when the server
 * says one may work. Never an empty list in place of a failed read.
 */
export function LiveProblem({
  problem,
  retryAfter,
  onRetry,
}: {
  problem: Problem;
  retryAfter?: number;
  onRetry?: () => void;
}) {
  const view = describeProblem(problem, retryAfter);
  const router = useRouter();
  const here = useReturnHere();
  const ended = view.state === "sign_in";
  useEffect(() => {
    if (ended) router.replace(withReturn("/auth/session-expired", here));
  }, [ended, here, router]);
  if (ended) {
    return (
      <p className="sd-empty" role="status">
        Your session ended. Opening the sign-in…
      </p>
    );
  }
  const stepUp =
    view.state === "step_up" ? (
      <a
        className="af-btn"
        data-variant="primary"
        data-size="sm"
        href={
          view.stepUp === "sign_in_again"
            ? signInHref({ returnTo: here, prompt: "login" })
            : signInHref({ returnTo: here, acr: "mfa" })
        }
      >
        {view.stepUp === "sign_in_again" ? "Sign in again" : "Confirm with a second factor"}
      </a>
    ) : null;
  return (
    <ProblemNotice
      view={view}
      actions={stepUp}
      retry={
        onRetry ? (
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        ) : null
      }
    />
  );
}

/**
 * Starts an account change at the identity provider (`/api/v1/auth/login?action=…`), a page
 * navigation. The identity provider collects everything; it returns here with the outcome.
 */
export function AccountActionLink({ action }: { action: AccountAction }) {
  const here = useReturnHere();
  return (
    <a
      className="af-btn"
      data-variant="secondary"
      data-size="sm"
      href={signInHref({ returnTo: here, action })}
    >
      {ACCOUNT_ACTIONS[action].start}
    </a>
  );
}

/** State S2: back from the identity provider, the address says how the change went. */
export function AccountActionBanner() {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const result = accountActionResult(search.get("action"), search.get("action_status"));
  if (!result) return null;
  return (
    <Alert
      tone={result.tone}
      title={result.title}
      actions={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const q = new URLSearchParams(search.toString());
            q.delete("action");
            q.delete("action_status");
            const qs = q.toString();
            router.replace(`${pathname}${qs ? `?${qs}` : ""}`);
          }}
        >
          Dismiss
        </Button>
      }
    >
      {result.message}
    </Alert>
  );
}

/** The time a panel was read at, for "3 h ago". Fixed for the panel's life, so it renders purely. */
export function useNow(): string {
  const [now] = useState(() => new Date().toISOString());
  return now;
}

/**
 * Accepting or declining one invitation. One `Idempotency-Key` per decision, kept when the same
 * answer is sent again (for example after a step-up). `onAnswered` gets the organization joined, or
 * null after declining.
 */
export function useInvitationDecision(
  invitationId: string,
  onAnswered: (joined: Organization | null) => void,
) {
  const [keys] = useState(() => ({ accept: newIdempotencyKey(), decline: newIdempotencyKey() }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const answer = async (kind: "accept" | "decline") => {
    setBusy(true);
    setProblem(null);
    const result = await answerInvitation(apiClient(), kind, invitationId, keys[kind]);
    setBusy(false);
    if (result.ok) onAnswered(result.data);
    else setProblem(result.problem);
  };
  return { busy, problem, answer };
}
