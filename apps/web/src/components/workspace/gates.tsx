"use client";

import { ArrowLeft, Building2, LogIn, PauseCircle, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { EmptyState } from "@agentforge/ui/react";
import { OWN_ORG_SLUG } from "@/data/preview";
import { useOrgContext } from "@/preview/context";
import { usePreviewState, useStore } from "@/preview/store";
import { Standalone as StandaloneLayout, type BrandPanel } from "@/components/workspace/standalone";
import type { AuthStep } from "@/preview/auth-steps";

export type { BrandPanel } from "@/components/workspace/standalone";

export const BRAND_PANEL: Record<AuthStep, BrandPanel> = {
  "sign-in": "workflow",
  "sign-up": "workflow",
  "verify-email": "security",
  recover: "security",
  mfa: "security",
  "mfa-recovery": "security",
  invitation: "organization",
  "select-organization": "organization",
  "create-organization": "organization",
  "access-denied": "quiet",
  "session-expired": "quiet",
  "signed-out": "quiet",
  "connect-provider": "security",
};

/** The signed-out layout with the preview's footer: its indicator and the way back to the preview. */
function Standalone({ panel, children }: { panel?: BrandPanel; children: ReactNode }) {
  return (
    <StandaloneLayout
      panel={panel}
      foot={
        <>
          <span className="preview-pill-static">Preview · Sample data</span>
          {/*
            Straight to the workspace, where "/" redirects. "/" is outside the preview's route group:
            leaving the group remounts the preview state, which silently signed a signed-out user back
            in (the preview keeps no session in storage).
          */}
          <Link href={`/${OWN_ORG_SLUG}`}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to the workspace preview
          </Link>
        </>
      }
    >
      {children}
    </StandaloneLayout>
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
      <Standalone panel="quiet">
        <EmptyState
          headingLevel={1}
          icon={<LogIn size={22} />}
          title={session.endReason === "expired" ? "Your session expired" : "You're signed out"}
          actions={
            <Link
              href={`/auth/sign-in?return=${encodeURIComponent(pathname)}`}
              className="af-btn"
              data-variant="primary"
            >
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
  const { data, sample, hydrated, session } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  // An account with no organization at all chooses where to work first: nothing is created for it
  // (owner decision P1, recorded in coordination records not yet published). Only the preview's
  // entry address moves on; any other address still says plainly that there is nothing there.
  const noOrganization =
    hydrated &&
    session.signedIn &&
    !ctx.org &&
    ctx.slug === OWN_ORG_SLUG &&
    !data.memberships.some((m) => m.userId === data.currentUserId);
  useEffect(() => {
    if (noOrganization) router.replace("/auth/select-organization");
  }, [noOrganization, router]);
  const pending = ctx.org
    ? data.invitations.find(
        (i) => i.orgId === ctx.org!.id && i.email === data.profile.email && i.status === "pending",
      )
    : undefined;
  return (
    <SignedInGate>
      {(!ctx.org && !hydrated) || noOrganization ? (
        // The device's sample-data choice is not applied yet: wait rather than say "not found".
        <div className="gate-wait" aria-busy="true" />
      ) : !ctx.org ? (
        <Standalone panel="quiet">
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
                  <button
                    type="button"
                    className="af-btn"
                    data-variant="secondary"
                    onClick={() => store.setSampleData(true)}
                  >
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
        <Standalone panel="quiet">
          <EmptyState
            headingLevel={1}
            icon={<ShieldAlert size={22} />}
            title={`You're not a member of ${ctx.org.name}`}
            actions={
              <>
                {pending?.token ? (
                  <Link
                    href={`/auth/invitation/${pending.token}`}
                    className="af-btn"
                    data-variant="primary"
                  >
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
      ) : ctx.org.status && ctx.org.status !== "active" ? (
        // State S3: the API refuses everything here with `tenant.suspended`, so nothing is shown.
        <Standalone panel="quiet">
          <EmptyState
            headingLevel={1}
            icon={<PauseCircle size={22} />}
            title={
              ctx.org.status === "suspended"
                ? `${ctx.org.name} is suspended`
                : `${ctx.org.name} is scheduled for deletion`
            }
            actions={
              <>
                <Link href="/auth/select-organization" className="af-btn" data-variant="primary">
                  Your organizations
                </Link>
                <button
                  type="button"
                  className="af-btn"
                  data-variant="ghost"
                  onClick={() => store.setOrganizationStatus(ctx.org!.id, "active")}
                >
                  Make it active again (preview only)
                </button>
              </>
            }
          >
            {ctx.org.status === "suspended"
              ? "Nothing in it can be opened or changed while it is suspended. Your other organizations are not affected."
              : "Nothing in it can be opened or changed any more. Your other organizations are not affected."}
          </EmptyState>
        </Standalone>
      ) : (
        children
      )}
    </SignedInGate>
  );
}

export { Standalone };
