import {
  ClipboardList,
  FileDiff,
  FlaskConical,
  GitPullRequest,
  KeyRound,
  ListChecks,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { Mark } from "@/components/shell/Logo";
import { ORG_ROLES, ORG_ROLE_LABELS } from "@/lib/roles";

/**
 * The brand panel varies with the journey, in one design language:
 * - `workflow` (sign-in, sign-up): the product loop, captioned "Example workflow";
 * - `security` (verification, recovery, second step): how sign-in is kept apart from the workspace;
 * - `organization` (invitations, choosing or creating an organization): the role catalogue;
 * - `quiet` (signed out, session expired, access denied): the brand line only.
 * Only `workflow` is illustrative; the others state how the product is designed.
 */
export type BrandPanel = "workflow" | "security" | "organization" | "quiet";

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
 * the brand panel is hidden and a compact header leads, so the form comes first on phones. Shared by
 * the preview and the live app; it imports nothing from the preview.
 */
export function Standalone({
  panel = "workflow",
  foot,
  children,
}: {
  panel?: BrandPanel;
  /** The footer line under the form; the preview puts its indicator and way back here. */
  foot?: ReactNode;
  children: ReactNode;
}) {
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
        {foot ? <footer className="auth-foot">{foot}</footer> : null}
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
