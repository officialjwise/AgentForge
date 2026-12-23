"use client";

import {
  ArrowLeft,
  Building2,
  ClipboardList,
  FileDiff,
  FlaskConical,
  GitPullRequest,
  KeyRound,
  ListChecks,
  LogIn,
  LogOut,
  PauseCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { EmptyState } from "@agentforge/ui/react";
import { OWN_ORG_SLUG } from "@/data/preview";
import { useOrgContext } from "@/preview/context";
import { usePreviewState, useStore } from "@/preview/store";
import { Mark } from "@/components/shell/Logo";
import { ORG_ROLES, ORG_ROLE_LABELS } from "@/lib/roles";
import type { AuthStep } from "@/preview/auth-steps";

/**
 * The brand panel varies with the journey, in one design language:
 * - `workflow` (sign-in, sign-up): the product loop, captioned "Example workflow";
 * - `security` (verification, recovery, second step): how sign-in is kept apart from the workspace;
 * - `organization` (invitations, choosing or creating an organization): the role catalogue;
 * - `quiet` (signed out, session expired, access denied): the brand line only.
 * Only `workflow` is illustrative; the others state how the product is designed.
 */
export type BrandPanel = "workflow" | "security" | "organization" | "quiet";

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

const PANEL_COPY: Record<BrandPanel, { tagline: string; lede: string }> = {
  workflow: {
    tagline: "From task to reviewed code.",
    lede: "Describe the work, follow the changes, see the tests and review the result in one workspace.",
  },
  security: {
    tagline: "Sign-in stays with the identity provider.",
    lede: "Passwords, second factors and recovery codes are entered only on AgentForge’s sign-in pages, never in the workspace.",
  },
  organization: {
    tagline: "One workspace for each team.",
    lede: "Projects, reviews and settings belong to an organization. Nothing is shared between organizations.",
  },
  quiet: {
    tagline: "From task to reviewed code.",
    lede: "Describe the work, follow the changes, see the tests and review the result in one workspace.",
  },
};

/**
 * The signed-out layout: a brand panel on the left and the form column on the right. Below 960 px
 * the brand panel is hidden and a compact header leads, so the form comes first on phones.
 */
function Standalone({ panel = "workflow", children }: { panel?: BrandPanel; children: ReactNode }) {
  const copy = PANEL_COPY[panel];
  return (
    <div className="auth-split">
      <aside className="auth-aside" aria-label="About AgentForge" data-panel={panel}>
        <div className="auth-aside-brand">
          <Mark size={26} />
          <span className="brand-name">AgentForge</span>
        </div>
        <div className="auth-aside-copy">
          <p className="auth-tagline">{copy.tagline}</p>
          <p className="auth-aside-lede">{copy.lede}</p>
        </div>
        {panel === "workflow" ? (
          <FlowIllustration />
        ) : panel === "security" ? (
          <SecurityPoints />
        ) : panel === "organization" ? (
          <RoleCatalogue />
        ) : (
          <div aria-hidden="true" />
        )}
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
            in (the preview keeps no session in storage).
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
  { icon: ListChecks, label: "Plan", detail: "Approved before any change is made" },
  { icon: FileDiff, label: "Changes", detail: "3 files · +42 −8" },
  { icon: FlaskConical, label: "Tests", detail: "128 passed · 0 failed" },
  { icon: GitPullRequest, label: "Review", detail: "Approved by a teammate" },
] as const;

const SECURITY_POINTS = [
  { icon: KeyRound, label: "Credentials", detail: "Entered only on the sign-in pages" },
  {
    icon: ShieldCheck,
    label: "Second step",
    detail: "Your organization can require one for everyone",
  },
  { icon: LogOut, label: "Sessions", detail: "Signing out ends the session" },
] as const;

function SecurityPoints() {
  return (
    <ul className="auth-points">
      {SECURITY_POINTS.map(({ icon: Icon, label, detail }) => (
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
    </ul>
  );
}

/** The six organization roles, as the server names them; each decides what a person can do. */
function RoleCatalogue() {
  return (
    <div className="auth-roles">
      <p className="auth-flow-label">Roles decide what each person can do</p>
      <ul>
        {ORG_ROLES.map((r) => (
          <li key={r}>{ORG_ROLE_LABELS[r]}</li>
        ))}
      </ul>
    </div>
  );
}

/** An original, static picture of the product's loop: an example, not a real task or result. */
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
      <figcaption>Example workflow</figcaption>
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
