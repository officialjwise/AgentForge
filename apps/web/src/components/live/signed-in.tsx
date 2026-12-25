"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Alert, Button } from "@agentforge/ui/react";
import { readSession, signOut, type Session } from "@/api/auth";
import { apiClient } from "@/api/client";
import { SettingsLink } from "@/components/settings/links";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { LiveSettingsDialog } from "@/components/live/settings/LiveSettingsDialog";
import { LiveSessionProvider, useReturnHere } from "@/components/live/settings/shared";
import type { BrandPanel } from "@/components/workspace/standalone";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import { safeReturn, withReturn } from "@/lib/return-path";
import { Heading, Page, Reference } from "./layout";

type SessionState =
  | { state: "loading" }
  | { state: "signed-in"; session: Session }
  | { state: "signed-out" }
  | { state: "failed"; problem: Problem };

/** The name to show for the person signed in: what they chose, their name, or their address. */
export function signedInName(session: Session): string {
  const { user } = session;
  return user.display_name || user.name || user.email || "your account";
}

/**
 * A live page for somebody signed in. It reads the session first; signed out, it opens the sign-in
 * page and keeps this address to come back to. Signed in, it gives its content the session, and the
 * person's own Settings and signing out sit in the footer. A page inside an organization passes
 * `settings="page"` and renders `LiveSettingsDialog` itself, with the membership it read.
 */
export function SignedIn({
  panel,
  settings = "personal",
  children,
}: {
  panel: BrandPanel;
  settings?: "personal" | "page";
  children: ReactNode;
}) {
  const router = useRouter();
  const here = useReturnHere();
  const [read, setRead] = useState<SessionState>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState<Problem | "busy" | null>(null);
  useEffect(() => {
    let live = true;
    readSession(apiClient()).then((result) => {
      if (!live) return;
      if (result.ok) setRead({ state: "signed-in", session: result.data });
      else if (describeProblem(result.problem).state === "sign_in")
        setRead({ state: "signed-out" });
      else setRead({ state: "failed", problem: result.problem });
    });
    return () => {
      live = false;
    };
  }, [attempt]);
  const signedOut = read.state === "signed-out";
  useEffect(() => {
    if (signedOut)
      router.replace(withReturn("/auth/sign-in", here === "/" ? null : safeReturn(here)));
  }, [signedOut, here, router]);

  if (read.state === "loading" || read.state === "signed-out") {
    return (
      <Page panel="quiet">
        <p className="auth-note" role="status">
          {read.state === "loading" ? "Checking your sign-in…" : "Opening the sign-in page…"}
        </p>
      </Page>
    );
  }
  if (read.state === "failed") {
    const view = describeProblem(read.problem);
    return (
      <Page panel="quiet">
        <Heading title={view.title}>{view.message}</Heading>
        <div className="auth-actions">
          <Button
            variant="primary"
            onClick={() => {
              setRead({ state: "loading" });
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </div>
        <Reference problem={read.problem} />
      </Page>
    );
  }

  const onSignOut = async () => {
    setSigningOut("busy");
    const outcome = await signOut(apiClient());
    if (outcome.ok) window.location.assign(outcome.next);
    else setSigningOut(outcome.result.ok ? null : outcome.result.problem);
  };
  const failed = signingOut !== null && signingOut !== "busy" ? signingOut : null;
  return (
    <LiveSessionProvider session={read.session}>
      <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
        <Page
          panel={panel}
          foot={
            <>
              <span className="subtle">
                Signed in as <span className="break-anywhere">{signedInName(read.session)}</span>
              </span>
              <span className="auth-foot-actions">
                <SettingsLink to="account" className="af-btn" data-variant="ghost" data-size="sm">
                  Settings
                </SettingsLink>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onSignOut}
                  disabled={signingOut === "busy"}
                >
                  {signingOut === "busy" ? "Signing out…" : "Sign out"}
                </Button>
              </span>
            </>
          }
        >
          {failed ? (
            <>
              <Alert tone="warning" title={describeProblem(failed).title}>
                {describeProblem(failed).message}
              </Alert>
              <Reference problem={failed} />
            </>
          ) : null}
          {children}
        </Page>
        {settings === "personal" ? <LiveSettingsDialog /> : null}
      </SettingsNavProvider>
    </LiveSessionProvider>
  );
}
