"use client";

import { Building2, LogIn, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { EmptyState } from "@agentforge/ui/react";
import { useOrgContext } from "@/preview/context";
import { usePreviewState } from "@/preview/store";
import { Mark } from "@/components/shell/Logo";

function Standalone({ children }: { children: ReactNode }) {
  return (
    <main id="main" tabIndex={-1} className="auth-page outline-none">
      <div className="auth-brand">
        <Mark size={28} />
        <span className="brand-name">AgentForge</span>
      </div>
      <div className="auth-card">{children}</div>
      <p className="auth-foot">
        <span className="af-fixture-label">Full-workspace preview · synthetic data</span>
      </p>
    </main>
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
  const { data } = usePreviewState();
  const pending = ctx.org
    ? data.invitations.find((i) => i.orgId === ctx.org!.id && i.email === data.profile.email && i.status === "pending")
    : undefined;
  return (
    <SignedInGate>
      {!ctx.org ? (
        <Standalone>
          <EmptyState
            headingLevel={1}
            icon={<Building2 size={22} />}
            title="Organization not found"
            actions={
              <Link href="/account/organizations" className="af-btn" data-variant="primary">
                Your organizations
              </Link>
            }
          >
            There is no organization at this address that you can open.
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
                <Link href="/account/organizations" className="af-btn" data-variant="secondary">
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
