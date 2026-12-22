"use client";

import { ArrowLeft, Building2, ClipboardList, FileDiff, FlaskConical, GitPullRequest, LogIn, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { EmptyState } from "@agentforge/ui/react";
import { OWN_ORG_SLUG } from "@/data/preview";
import { useOrgContext } from "@/preview/context";
import { usePreviewState, useStore } from "@/preview/store";
import { Mark } from "@/components/shell/Logo";

/**
 * The signed-out layout: a brand panel on the left and the form column on the right. Below 960 px
 * the brand panel is hidden and a compact header leads, so the form comes first on phones.
 */
function Standalone({ children }: { children: ReactNode }) {
  return (
    <div className="auth-split">
      <aside className="auth-aside" aria-label="About AgentForge">
        <div className="auth-aside-brand">
          <Mark size={26} />
          <span className="brand-name">AgentForge</span>
        </div>
        <div className="auth-aside-copy">
          <p className="auth-tagline">From task to reviewed code.</p>
          <p className="auth-aside-lede">Describe the work, follow the changes, see the tests and review the result in one workspace.</p>
        </div>
        <FlowIllustration />
      </aside>
      <main id="main" tabIndex={-1} className="auth-main outline-none">
        <header className="auth-compact-brand">
          <Mark size={24} />
          <span className="brand-name">AgentForge</span>
        </header>
        <div className="auth-panel">{children}</div>
        <footer className="auth-foot">
          <span className="preview-pill-static">Preview · Sample data</span>
          {/*
            Straight to the workspace, where "/" redirects. "/" is outside the preview's route group:
            leaving the group remounts the preview state, which silently signed a signed-out user back
            in (the preview keeps no session in storage, DEC-1D-160).
          */}
          <Link href={`/${OWN_ORG_SLUG}`}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to the workspace preview
          </Link>
        </footer>
      </main>
    </div>
  );
}

const FLOW = [
  { icon: ClipboardList, label: "Task", detail: "Add rate limiting to the sign-in endpoint" },
  { icon: FileDiff, label: "Changes", detail: "3 files · +42 −8" },
  { icon: FlaskConical, label: "Tests", detail: "128 passed · 0 failed" },
  { icon: GitPullRequest, label: "Review", detail: "Approved by a teammate" },
] as const;

/** An original, static illustration of the product's loop. Illustrative only: no real task or result. */
function FlowIllustration() {
  return (
    <figure className="auth-flow">
      <ol>
        {FLOW.map(({ icon: Icon, label, detail }) => (
          <li key={label} className="auth-flow-step">
            <span className="auth-flow-icon" aria-hidden="true">
              <Icon size={15} />
            </span>
            <span className="auth-flow-text">
              <span className="auth-flow-label">{label}</span>
              <span className="auth-flow-detail">{detail}</span>
            </span>
          </li>
        ))}
      </ol>
      <figcaption>Illustrative example</figcaption>
    </figure>
  );
}

/**
 * In the product the backend-for-frontend redirects a signed-out request to sign-in before any page
 * renders. The preview shows the equivalent screen instead of the workspace.
 */
export function SignedInGate({ children }: { children: ReactNode }) {
  const { session } = usePreviewState();
  const pathname = usePathname();
  if (!session.signedIn) {
    return (
      <Standalone>
        <EmptyState
          headingLevel={1}
          icon={<LogIn size={22} />}
          title={session.endReason === "expired" ? "Your session expired" : "You're signed out"}
          actions={
            <Link href={`/auth/sign-in?return=${encodeURIComponent(pathname)}`} className="af-btn" data-variant="primary">
              Sign in
            </Link>
          }
        >
          Sign in to open this page. Nothing from your previous session is shown until you do.
        </EmptyState>
      </Standalone>
    );
  }
  return <>{children}</>;
}

/** Organization access: unknown slug, or an organization you are not a member of. No data from it is shown. */
export function OrgGate({ children }: { children: ReactNode }) {
  const ctx = useOrgContext();
  const { data, sample, hydrated } = usePreviewState();
  const store = useStore();
  const pending = ctx.org
    ? data.invitations.find((i) => i.orgId === ctx.org!.id && i.email === data.profile.email && i.status === "pending")
    : undefined;
  return (
    <SignedInGate>
      {!ctx.org && !hydrated ? (
        // The device's sample-data choice is not applied yet: wait rather than say "not found".
        <div className="gate-wait" aria-busy="true" />
      ) : !ctx.org ? (
        <Standalone>
          <EmptyState
            headingLevel={1}
            icon={<Building2 size={22} />}
            title="Organization not found"
            actions={
              <>
                <Link href="/auth/select-organization" className="af-btn" data-variant="primary">
                  Your organizations
                </Link>
                {!sample ? (
                  <button type="button" className="af-btn" data-variant="secondary" onClick={() => store.setSampleData(true)}>
                    Turn on sample data
                  </button>
                ) : null}
              </>
            }
          >
            {sample
              ? "There is no organization at this address that you can open."
              : "There is no organization at this address that you can open. The sample organizations appear only when sample data is on."}
          </EmptyState>
        </Standalone>
      ) : !ctx.membership ? (
        <Standalone>
          <EmptyState
            headingLevel={1}
            icon={<ShieldAlert size={22} />}
            title={`You're not a member of ${ctx.org.name}`}
            actions={
              <>
                {pending?.token ? (
                  <Link href={`/auth/invitation/${pending.token}`} className="af-btn" data-variant="primary">
                    Review your invitation
                  </Link>
                ) : null}
                <Link href="/auth/select-organization" className="af-btn" data-variant="secondary">
                  Your organizations
                </Link>
              </>
            }
          >
            {pending
              ? "You have a pending invitation to this organization. Accept it to see its projects."
              : "Ask an owner of this organization to invite you. Nothing from it is shown here."}
          </EmptyState>
        </Standalone>
      ) : (
        children
      )}
    </SignedInGate>
  );
}

export { Standalone };
