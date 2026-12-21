"use client";

import {
  ArrowLeft,
  CircleCheck,
  Clock,
  Fingerprint,
  KeyRound,
  LifeBuoy,
  LogIn,
  LogOut,
  ShieldBan,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Alert, Button, buttonProps } from "@agentforge/ui/react";
import { formatUtc } from "@/lib/format";
import { messages } from "@/messages/en";
import { actorOf, usePreviewState } from "@/preview/runtime";
import { ROLES } from "@/domain/roles";
import { AuthSplit } from "./AuthSplit";
import type { FlowId } from "./flows";

type Phase = "idle" | "redirecting" | "provider" | "returning" | "done";

/**
 * A simulated identity-provider handoff. Nothing is typed into the console: the real flow redirects
 * to the staff realm (3B decisions pending), which owns every credential and authenticator.
 */
function useHandoff() {
  const [phase, setPhase] = useState<Phase>("idle");
  useEffect(() => {
    if (phase === "redirecting") {
      const t = setTimeout(() => setPhase("provider"), 700);
      return () => clearTimeout(t);
    }
    if (phase === "returning") {
      const t = setTimeout(() => setPhase("done"), 700);
      return () => clearTimeout(t);
    }
  }, [phase]);
  return {
    phase,
    start: () => setPhase("redirecting"),
    approve: () => setPhase("returning"),
    reset: () => setPhase("idle"),
  };
}

function Heading({
  icon: Icon,
  tone,
  title,
  children,
}: {
  icon: LucideIcon;
  tone?: "danger" | "warning";
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="auth-heading">
      <span className="auth-icon" data-tone={tone}>
        <Icon size={20} aria-hidden="true" />
      </span>
      <h1 className="auth-title">{title}</h1>
      <p className="auth-lede">{children}</p>
    </div>
  );
}

function Handoff({
  phase,
  onApprove,
  action,
}: {
  phase: Phase;
  onApprove: () => void;
  action: string;
}) {
  if (phase === "redirecting" || phase === "returning") {
    return (
      <div className="handoff" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p className="muted">
          {phase === "redirecting"
            ? "Redirecting to the staff identity provider…"
            : "Returning to the staff console…"}
        </p>
      </div>
    );
  }
  if (phase === "provider") {
    return (
      <div className="provider-sample" role="group" aria-labelledby="idp-title">
        <p id="idp-title" className="font-medium">
          Sample identity provider
        </p>
        <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
          Not a real sign-in page. The staff realm owns this step; the provider is an open 3B
          decision.
        </p>
        <Button variant="primary" onClick={onApprove}>
          <KeyRound size={16} aria-hidden="true" /> {action}
        </Button>
      </div>
    );
  }
  return null;
}

function Foot({ children }: { children?: ReactNode }) {
  return (
    <p className="auth-foot">
      <Link href="/walkthroughs" className="inline-link" style={{ fontSize: "inherit" }}>
        <ArrowLeft size={13} aria-hidden="true" /> All walkthroughs
      </Link>
      <span>Synthetic walkthrough · nothing here signs you in</span>
      {children}
    </p>
  );
}

export function AuthFlow({ flow }: { flow: FlowId }) {
  const s = usePreviewState();
  const h = useHandoff();
  const me = s ? actorOf(s) : null;
  // The example action comes from the preview data, so no fixture value is written into this
  // component (and none reaches the integrated build, e2e/integrated.spec.ts).
  const example = s?.approvals.find((a) => a.state === "proposed" && a.cls === "B") ?? null;
  const band = (
    <>
      <strong>{messages.env.label}</strong>
      <span className="env-sep" aria-hidden="true" />
      <span className="env-detail">
        Isolated fixture preview · synthetic walkthrough · no credential is collected
      </span>
    </>
  );
  const persona = me
    ? `${me.name} (${me.roles.map((r) => ROLES[r].label).join(", ")})`
    : "the selected persona";

  let body: ReactNode;
  switch (flow) {
    case "sign-in":
      body =
        h.phase === "done" ? (
          <>
            <Heading icon={CircleCheck} title="Signed in">
              Signed in as {persona} through the staff realm (simulated). The session is bound to
              the staff audience and cookie only.
            </Heading>
            <div className="auth-actions">
              <Link href="/" {...buttonProps({ variant: "primary" })}>
                Continue to the console
              </Link>
            </div>
          </>
        ) : (
          <>
            <Heading icon={LogIn} title="Sign in to the staff console">
              Staff accounts only. You continue at the staff identity provider and confirm with a
              passkey; the console never sees a password or code.
            </Heading>
            {h.phase === "idle" ? (
              <div className="auth-actions">
                <Button variant="primary" onClick={h.start}>
                  <ShieldCheck size={16} aria-hidden="true" /> Continue with staff sign-in
                </Button>
              </div>
            ) : (
              <Handoff
                phase={h.phase}
                onApprove={h.approve}
                action="Confirm with a passkey (virtual)"
              />
            )}
            <Alert tone="info" title="Customer accounts do not work here">
              A customer session is never reused or upgraded. The staff realm issues its own token
              for its own audience.
            </Alert>
          </>
        );
      break;
    case "step-up":
      body =
        h.phase === "done" ? (
          <>
            <Heading icon={CircleCheck} title="Verified for this action">
              The step-up applies to this one action and expires with it. The next sensitive action
              asks again.
            </Heading>
            <div className="auth-actions">
              <Link href="/approvals" {...buttonProps({ variant: "primary" })}>
                Back to approvals
              </Link>
            </div>
          </>
        ) : (
          <>
            <Heading icon={Fingerprint} title="Confirm it is you">
              A sensitive action needs a fresh, phishing-resistant confirmation.
            </Heading>
            <dl className="kv kv-tight auth-context">
              <dt>Action</dt>
              <dd>
                {example ? (
                  <>
                    Approve <span className="mono">{example.id}</span> · {example.title}
                  </>
                ) : (
                  "Approve a class B proposal"
                )}
              </dd>
              <dt>Class</dt>
              <dd>B · second approver</dd>
              <dt>Account</dt>
              <dd>{me?.email ?? "staff principal"}</dd>
            </dl>
            {h.phase === "idle" ? (
              <div className="auth-actions">
                <Button variant="primary" onClick={h.start}>
                  <Fingerprint size={16} aria-hidden="true" /> Use a passkey
                </Button>
                <Link href="/approvals" {...buttonProps({ variant: "ghost" })}>
                  Cancel
                </Link>
              </div>
            ) : (
              <Handoff
                phase={h.phase}
                onApprove={h.approve}
                action="Confirm with a passkey (virtual)"
              />
            )}
          </>
        );
      break;
    case "expired":
      body = (
        <>
          <Heading icon={Clock} tone="warning" title="Your session ended">
            The staff session reached its idle or absolute limit. Both durations are set by the
            staff realm (3C); the console shows no value until they exist.
          </Heading>
          <ul className="rule-list">
            <li>Proposals and decisions already submitted are kept on the server.</li>
            <li>Text in an open dialog was not saved.</li>
            <li>Signing in again starts a new session with a new step-up.</li>
          </ul>
          <div className="auth-actions">
            <Link href="/auth/sign-in" {...buttonProps({ variant: "primary" })}>
              Sign in again
            </Link>
          </div>
        </>
      );
      break;
    case "denied":
      body = (
        <>
          <Heading icon={ShieldBan} tone="danger" title="This account cannot use the staff console">
            The identity provider confirmed who you are, but the staff realm found no active
            platform role for this account.
          </Heading>
          <dl className="kv kv-tight auth-context">
            <dt>Reason code</dt>
            <dd className="mono">role_not_permitted</dd>
            <dt>Correlation</dt>
            <dd className="mono">cor-5d02b7</dd>
            <dt>Recorded</dt>
            <dd>As a denied decision in the platform audit trail</dd>
          </dl>
          <Alert tone="warning" title="Customer account?">
            Customer accounts never work here, whatever their organization role. Use the customer
            workspace instead.
          </Alert>
          <div className="auth-actions">
            <Link href="/auth/signed-out" {...buttonProps({ variant: "primary" })}>
              Sign out
            </Link>
            <Link href="/walkthroughs" {...buttonProps({ variant: "ghost" })}>
              Ask a Platform Owner for a role
            </Link>
          </div>
        </>
      );
      break;
    case "suspended":
      body = (
        <>
          <Heading icon={ShieldOff} tone="danger" title="Your staff account is suspended">
            All sessions were revoked when the account was suspended. Nothing you started was
            deleted.
          </Heading>
          <dl className="kv kv-tight auth-context">
            <dt>Suspended</dt>
            <dd className="mono">{formatUtc("2026-12-19T11:20:00Z")}</dd>
            <dt>By</dt>
            <dd>Super Administrator (synthetic)</dd>
            <dt>Reinstatement</dt>
            <dd>A governed proposal (class B) by another administrator</dd>
          </dl>
          <div className="auth-actions">
            <Link href="/auth/signed-out" {...buttonProps({ variant: "primary" })}>
              Sign out
            </Link>
          </div>
        </>
      );
      break;
    case "signed-out":
      body = (
        <>
          <Heading icon={LogOut} title="You are signed out">
            The staff session ended, its tokens were revoked and the staff cookie was cleared. Other
            browser sessions are unaffected.
          </Heading>
          <div className="auth-actions">
            <Link href="/auth/sign-in" {...buttonProps({ variant: "primary" })}>
              Sign in again
            </Link>
          </div>
        </>
      );
      break;
    case "bootstrap":
      body = (
        <>
          <Heading icon={Sparkles} title="Create the first Platform Owner">
            A one-time ceremony run by the operator. It enrolls a phishing-resistant authenticator
            and records the grant; there is no default account and no master credential.
          </Heading>
          <ol className="procedure procedure-compact">
            <li data-state="done">
              <span className="procedure-n" aria-hidden="true">
                1
              </span>
              <span>
                <span className="row-title block">Present the bootstrap token out of band</span>
                <span className="row-sub block">The console never displays or accepts it.</span>
              </span>
            </li>
            <li data-state="done">
              <span className="procedure-n" aria-hidden="true">
                2
              </span>
              <span>
                <span className="row-title block">Enroll a passkey with the staff realm</span>
                <span className="row-sub block">At the identity provider, not in the console.</span>
              </span>
            </li>
            <li data-state="done">
              <span className="procedure-n" aria-hidden="true">
                3
              </span>
              <span>
                <span className="row-title block">Declare operational roles</span>
                <span className="row-sub block">Ownership grants none by itself.</span>
              </span>
            </li>
          </ol>
          <Alert tone="success" title="Already redeemed">
            The ceremony completed on {formatUtc("2026-12-01T09:00:00Z")} (record AUD-00001). The
            token cannot be redeemed twice.
          </Alert>
          <div className="auth-actions">
            <Link href="/recovery" {...buttonProps({ variant: "secondary" })}>
              Bootstrap and recovery
            </Link>
          </div>
        </>
      );
      break;
    case "recovery":
      body = (
        <>
          <Heading icon={LifeBuoy} title="Recover owner access">
            Recovery starts outside the console, from a trust anchor held outside the application
            and outside the cloud account it recovers.
          </Heading>
          <ul className="rule-list">
            <li>Every active owner is notified when recovery starts.</li>
            <li>
              A waiting period applies; its length is an owner decision (OD-18) with no value yet.
            </li>
            <li>Any active owner can cancel during the wait.</li>
            <li>This page never asks for a recovery code, key or secret.</li>
          </ul>
          <div className="auth-actions">
            <Link href="/recovery" {...buttonProps({ variant: "secondary" })}>
              Readiness and procedure
            </Link>
          </div>
        </>
      );
      break;
  }

  return (
    <AuthSplit band={band}>
      <div className="auth-card">
        {body}
        <Foot />
      </div>
    </AuthSplit>
  );
}
