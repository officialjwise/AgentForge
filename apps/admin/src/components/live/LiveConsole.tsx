"use client";

import { CloudOff, ShieldBan, ShieldCheck } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Button } from "@agentforge/ui/react";
import type { Problem } from "@/api/problem";
import { heldRoles } from "@/api/roles";
import { loadSession, reloadSession, useSession } from "@/api/session";
import { panelForPath, panelVisible } from "@/domain/panels";
import NotFound from "@/app/not-found";
import { AuthMessage, SignIn, SignInLink } from "./LiveAuth";
import { HIDDEN_PANELS, LiveShell } from "./LiveShell";
import { NotConnected, NotInYourRoles } from "./NotConnected";

/** No answer about the session. The console opens nothing and does not guess. */
function Unavailable({ problem, pathname }: { problem: Problem; pathname: string }) {
  const refused = problem.status === 403;
  return (
    <AuthMessage
      icon={refused ? ShieldBan : CloudOff}
      tone="warning"
      title={refused ? "This account cannot open the console" : "The console cannot be reached"}
      lede={
        refused
          ? "The administration API refused it. Sign in with another staff account, or ask an administrator."
          : "The administration API did not answer, so the console cannot tell who is signed in. Your session is not affected."
      }
    >
      <div className="auth-actions">
        {refused ? (
          <SignInLink returnTo={pathname}>Sign in with another account</SignInLink>
        ) : (
          <Button variant="primary" size="lg" onClick={reloadSession}>
            Try again
          </Button>
        )}
      </div>
      {problem.retryAfter || problem.reference ? (
        <p className="auth-foot">
          {problem.retryAfter ? <span>Wait {problem.retryAfter} seconds first.</span> : null}
          {problem.reference ? (
            <span>
              Reference: <span className="mono break-anywhere">{problem.reference}</span>
            </span>
          ) : null}
        </p>
      ) : null}
    </AuthMessage>
  );
}

/**
 * The integrated build's console. It asks the administration API who is signed in, and draws a page
 * only for a session the API confirmed. No page reads its own data yet: each says so.
 */
export function LiveConsole() {
  const state = useSession();
  const pathname = usePathname();
  useEffect(() => {
    void loadSession();
  }, []);

  if (state.status === "loading")
    return (
      <AuthMessage
        icon={ShieldCheck}
        title="Checking your sign-in"
        lede="One moment: the console asks the administration API who is signed in."
      >
        <div className="handoff" role="status">
          <span className="spinner" aria-hidden="true" />
          <p className="muted">Checking…</p>
        </div>
      </AuthMessage>
    );
  if (state.status === "signed_out") return <SignIn returnTo={pathname} ended={state.ended} />;
  if (state.status === "unavailable")
    return <Unavailable problem={state.problem} pathname={pathname} />;

  const panel = panelForPath(pathname);
  if (!panel || HIDDEN_PANELS.includes(panel.id)) return <NotFound />;
  const roles = heldRoles(state.me);
  return (
    <LiveShell me={state.me}>
      {panelVisible(roles, panel.id) ? (
        <NotConnected panel={panel} />
      ) : (
        <NotInYourRoles panel={panel} none={roles.length === 0} />
      )}
    </LiveShell>
  );
}
