"use client";

import { LogIn, LogOut, ShieldAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, buttonProps } from "@agentforge/ui/react";
import { useEnvironment } from "@/lib/environment";
import { signInError, signInHref, type SignInError } from "@/lib/sign-in";
import { messages } from "@/messages/en";
import { AuthSplit } from "../auth/AuthSplit";
import type { FlowId } from "../auth/flows";

/** One message on the staff sign-in layout: what the state is, and the one thing to do next. */
export function AuthMessage({
  icon: Icon,
  tone,
  title,
  lede,
  children,
}: {
  icon: LucideIcon;
  tone?: "danger" | "warning";
  title: string;
  lede: ReactNode;
  children?: ReactNode;
}) {
  const environment = useEnvironment();
  return (
    <AuthSplit
      band={
        <>
          <strong>{messages.env.label}</strong>
          <span className="env-sep" aria-hidden="true" />
          <span className="env-detail">{environment}</span>
        </>
      }
    >
      <div className="auth-card">
        <div className="auth-heading">
          <span className="auth-icon" data-tone={tone}>
            <Icon size={20} aria-hidden="true" />
          </span>
          <h1 className="auth-title">{title}</h1>
          <p className="auth-lede">{lede}</p>
        </div>
        {children}
      </div>
    </AuthSplit>
  );
}

/** A page link, not a router link: signing in leaves the console and must never be prefetched. */
export function SignInLink({ returnTo, children }: { returnTo?: string; children: ReactNode }) {
  return (
    <a href={signInHref(returnTo)} {...buttonProps({ variant: "primary", size: "lg" })}>
      <LogIn size={16} aria-hidden="true" /> {children}
    </a>
  );
}

const ERRORS: Record<SignInError, { title: string; body: string }> = {
  cancelled: {
    title: "You stopped the sign-in",
    body: "Nothing has changed. Start again when you are ready.",
  },
  expired: {
    title: "The sign-in took too long",
    body: "It is no longer valid. Start again.",
  },
  unavailable: {
    title: "The sign-in service did not answer",
    body: "Wait a moment, then start again. If it happens again, tell whoever runs the platform.",
  },
  account_disabled: {
    title: "This staff account is suspended",
    body: "Another administrator can reinstate it. Signing in again does not help until then.",
  },
  failed: {
    title: "The sign-in did not work",
    body: "Start again. If it happens again, tell whoever runs the platform.",
  },
};

export function SignIn({
  returnTo,
  error,
  ended = false,
}: {
  returnTo?: string;
  error?: string;
  /** The person had a session and it is over. */
  ended?: boolean;
}) {
  const failure = signInError(error);
  return (
    <AuthMessage
      icon={LogIn}
      title={ended ? "Your session has ended" : "Sign in to the staff console"}
      lede={
        ended
          ? "Sign in again to go on where you were. Nothing was sent after the session ended."
          : "Staff accounts only. Customer accounts do not work here."
      }
    >
      {failure ? (
        <Alert tone="warning" title={ERRORS[failure].title}>
          {ERRORS[failure].body}
        </Alert>
      ) : null}
      <div className="auth-actions">
        <SignInLink returnTo={returnTo}>{ended ? "Sign in again" : "Sign in"}</SignInLink>
      </div>
      <p className="auth-foot">
        <span>
          You enter your password and second factor on the staff identity provider&apos;s page. The
          console never sees them.
        </span>
      </p>
    </AuthMessage>
  );
}

function SignedOut() {
  return (
    <AuthMessage
      icon={LogOut}
      title="You are signed out"
      lede="To use the console again, sign in. On a shared computer, close this browser window as well."
    >
      <div className="auth-actions">
        <SignInLink>Sign in again</SignInLink>
      </div>
    </AuthMessage>
  );
}

/** The integrated build's sign-in pages. They work without a session and send no request. */
export function LiveAuth({
  flow,
  returnTo,
  error,
}: {
  flow: FlowId;
  returnTo?: string;
  error?: string;
}) {
  if (flow === "signed-out") return <SignedOut />;
  if (flow === "sign-in") return <SignIn returnTo={returnTo} error={error} />;
  // The route answers 404 for every other flow in this build (LIVE_FLOWS); this never shows one.
  return (
    <AuthMessage
      icon={ShieldAlert}
      tone="warning"
      title="There is no such page"
      lede="This address belongs to the preview."
    />
  );
}
