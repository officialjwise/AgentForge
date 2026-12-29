"use client";

import { CircleAlert, CloudOff, ShieldBan, ShieldCheck } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Button } from "@agentforge/ui/react";
import type { Problem } from "@/api/problem";
import { heldRoles, mayRead, type StaffMe } from "@/api/roles";
import { loadSession, reloadSession, useSession, type StaffSession } from "@/api/session";
import { panelForPath, panelVisible, type Panel } from "@/domain/panels";
import NotFound from "@/app/not-found";
import { ApprovalDetail } from "./ApprovalDetail";
import { Approvals } from "./Approvals";
import { AuthMessage, SignIn, SignInLink } from "./LiveAuth";
import { alsoReadable, HIDDEN_PANELS, LiveShell } from "./LiveShell";
import { NotConnected, NotInYourRoles } from "./NotConnected";
import { Reviews } from "./Reviews";
import { Staff } from "./Staff";
import { StaffDetail } from "./StaffDetail";

/** What the console may say about an answer that names nobody. It claims silence only for silence. */
function unavailable(status: number) {
  if (status === 403)
    return {
      icon: ShieldBan,
      title: "This account cannot open the console",
      lede: "The administration API refused it. Sign in with another staff account, or ask an administrator.",
    };
  if (status === 0 || status >= 500)
    return {
      icon: CloudOff,
      title: "The console cannot be reached",
      lede: "The administration API did not answer, so the console cannot tell who is signed in. Your session is not affected.",
    };
  if (status === 429)
    return {
      icon: CircleAlert,
      title: "Too many requests",
      lede: "The administration API asks you to wait before the console checks your sign-in again. This does not sign you out.",
    };
  return {
    icon: CircleAlert,
    title: "Your sign-in could not be checked",
    lede: "The administration API answered, but the console cannot tell from it who is signed in.",
  };
}

/** No usable answer about the session. The console opens nothing and does not guess. */
function Unavailable({ problem, pathname }: { problem: Problem; pathname: string }) {
  const refused = problem.status === 403;
  return (
    <AuthMessage tone="warning" {...unavailable(problem.status)}>
      <div className="auth-actions">
        {refused ? (
          <SignInLink returnTo={pathname}>Sign in with another account</SignInLink>
        ) : (
          <Button variant="primary" onClick={reloadSession}>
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

/** The page of a panel. One whose service the console does not read yet says so. */
function PanelPage({
  panel,
  pathname,
  session,
  me,
}: {
  panel: Panel;
  pathname: string;
  session: StaffSession;
  me: StaffMe;
}) {
  if (panel.id === "approvals") {
    if (pathname === panel.href) return <Approvals reviews={mayRead(me, "review.read")} />;
    const id = pathname.slice(panel.href.length + 1);
    return id === "reviews" ? (
      <Reviews session={session} />
    ) : (
      <ApprovalDetail id={id} session={session} />
    );
  }
  if (panel.id === "staff")
    return pathname === panel.href ? (
      <Staff />
    ) : (
      <StaffDetail id={pathname.slice(panel.href.length + 1)} />
    );
  return <NotConnected panel={panel} />;
}

/**
 * The integrated build's console. It asks the administration API who is signed in, and draws a page
 * only for a session the API confirmed.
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
      {panelVisible(roles, panel.id) || alsoReadable(state.me).includes(panel.id) ? (
        <PanelPage panel={panel} pathname={pathname} session={state.session} me={state.me} />
      ) : (
        <NotInYourRoles panel={panel} none={roles.length === 0} />
      )}
    </LiveShell>
  );
}
