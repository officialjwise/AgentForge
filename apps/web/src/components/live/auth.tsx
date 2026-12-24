"use client";

import { Building2, Clock, LogOut, Mail, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert, Button } from "@agentforge/ui/react";
import { apiReturn, readSignInMethods, signInError, signInHref, SIGN_IN_ERRORS } from "@/api/auth";
import { apiClient } from "@/api/client";
import { openFirst } from "@/api/organizations";
import { ProviderMark } from "@/components/auth/ProviderMark";
import { LiveProblem, useRead } from "@/components/live/settings/shared";
import {
  offersSignUp,
  signInOptions,
  signUpOptions,
  type ProviderDiscovery,
} from "@/lib/auth-providers";
import { PROVIDER_BRANDS } from "@/lib/identity-providers";
import { withReturn } from "@/lib/return-path";
import { Heading, Page } from "./layout";
import { SignedIn } from "./signed-in";

/**
 * The live signed-out pages (3D-4): the approved design of the sign-in screens, on the server's
 * answers. Every way in is a link to `/api/v1/auth/login` (src/api/auth.ts); the identity provider
 * collects every credential. Nothing here is sample data and nothing is simulated.
 */

type Load<T> = { state: "loading" } | { state: "done"; value: T };

function useSignInMethods(): [Load<ProviderDiscovery>, () => void] {
  const [methods, setMethods] = useState<Load<ProviderDiscovery>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    readSignInMethods(apiClient()).then((value) => {
      if (live) setMethods({ state: "done", value });
    });
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setMethods({ state: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return [methods, retry];
}

function ProviderLinks({
  mode,
  discovery,
  returnTo,
  onRetry,
}: {
  mode: "sign-in" | "sign-up";
  discovery: ProviderDiscovery;
  returnTo: string | null;
  onRetry: () => void;
}) {
  const options = mode === "sign-up" ? signUpOptions(discovery) : signInOptions(discovery);
  const verb = mode === "sign-up" ? "Sign up" : "Continue";
  const prompt = mode === "sign-up" ? ("create" as const) : undefined;
  if (options.none) {
    return (
      <div className="provider-choices">
        {options.none === "discovery-unavailable" ? (
          <Alert
            tone="warning"
            title="Sign-in options can’t be loaded"
            actions={
              <Button variant="secondary" size="sm" onClick={onRetry}>
                Try again
              </Button>
            }
          >
            Nothing was sent. Try again in a moment.
          </Alert>
        ) : options.none === "registration-closed" ? (
          <Alert tone="info" title="Registration isn’t open">
            New accounts can’t be created right now. If you already have an account, sign in.
          </Alert>
        ) : (
          <Alert tone="warning" title="No sign-in method is available">
            Contact your administrator or AgentForge support.
          </Alert>
        )}
      </div>
    );
  }
  const social = PROVIDER_BRANDS.filter((p) => options.social.includes(p.id));
  return (
    <div className="provider-choices">
      {social.length ? (
        <div
          className="provider-grid"
          data-count={social.length}
          role="group"
          aria-label={`${verb} with a provider`}
        >
          {social.map((p) => (
            <a
              key={p.id}
              className="provider-btn"
              data-provider={p.id}
              href={signInHref({ returnTo, provider: p.id, prompt })}
            >
              <ProviderMark provider={p} />
              <span>
                {verb} with {p.label}
              </span>
            </a>
          ))}
        </div>
      ) : null}
      {options.divider ? (
        <div className="auth-divider" role="separator">
          <span>or</span>
        </div>
      ) : null}
      {options.password ? (
        <a className="provider-btn provider-sso" href={signInHref({ returnTo, prompt })}>
          <Mail size={16} aria-hidden="true" />
          <span>{verb} with email</span>
        </a>
      ) : null}
      {options.sso ? (
        // The contract has no provider value for company SSO: the identity provider's own page
        // offers it after the plain sign-in.
        <a className="provider-btn provider-sso" href={signInHref({ returnTo, prompt })}>
          <Building2 size={16} aria-hidden="true" />
          <span>{verb} with company SSO</span>
        </a>
      ) : null}
    </div>
  );
}

function useReturn(): { returnTo: string | null; rejected: boolean } {
  const raw = useSearchParams().get("return");
  const returnTo = apiReturn(raw);
  return { returnTo, rejected: raw !== null && returnTo === null };
}

/** `/auth/sign-in` and `/auth/sign-up` in the live app. */
export function LiveSignIn({ mode }: { mode: "sign-in" | "sign-up" }) {
  const [methods, retry] = useSignInMethods();
  const { returnTo, rejected } = useReturn();
  const error = signInError(useSearchParams().get("error"));
  const discovery = methods.state === "done" ? methods.value : null;
  return (
    <Page panel="workflow">
      {mode === "sign-in" ? (
        <Heading title="Sign in to AgentForge">
          Use your AgentForge account to open the web workspace.
        </Heading>
      ) : (
        <Heading title="Create your account">
          Your account is created at the provider you choose. AgentForge receives only your verified
          name and email.
        </Heading>
      )}
      {error ? (
        <Alert
          tone={error === "cancelled" ? "info" : "warning"}
          title={SIGN_IN_ERRORS[error].title}
        >
          {SIGN_IN_ERRORS[error].message}
        </Alert>
      ) : null}
      {rejected ? (
        <Alert tone="warning" title="Return address ignored">
          The link asked to return somewhere outside the workspace, so you will start at the
          workspace instead.
        </Alert>
      ) : null}
      {discovery === null ? (
        <p className="auth-note" role="status">
          Loading sign-in options…
        </p>
      ) : (
        <ProviderLinks mode={mode} discovery={discovery} returnTo={returnTo} onRetry={retry} />
      )}
      {returnTo ? (
        <p className="auth-note">
          After you sign in you return to <span className="af-mono break-anywhere">{returnTo}</span>
          .
        </p>
      ) : null}
      <div className="auth-links">
        {mode === "sign-in" ? (
          discovery !== null && offersSignUp(discovery) ? (
            <span>
              New here? <Link href={withReturn("/auth/sign-up", returnTo)}>Create an account</Link>
            </span>
          ) : null
        ) : (
          <span>
            Already have an account?{" "}
            <Link href={withReturn("/auth/sign-in", returnTo)}>Sign in</Link>
          </span>
        )}
      </div>
    </Page>
  );
}

/** `/auth/signed-out`: where the identity provider sends the browser after signing out. */
export function LiveSignedOut() {
  return (
    <Page panel="quiet">
      <Heading icon={<LogOut size={18} />} title="You’re signed out">
        Your session ended on this device. Other devices stay signed in until you sign out there or
        end those sessions.
      </Heading>
      <div className="auth-actions">
        <Link className="af-btn" data-variant="primary" href="/auth/sign-in">
          Sign in again
        </Link>
      </div>
    </Page>
  );
}

/** `/auth/session-expired`: the session ended (401 `auth.unauthenticated` or `auth.session_revoked`). */
export function LiveSessionExpired() {
  const { returnTo } = useReturn();
  return (
    <Page panel="quiet">
      <Heading icon={<Clock size={18} />} title="Your session expired">
        For your security you were signed out. Sign in again to continue where you were.
      </Heading>
      <div className="auth-actions">
        <a className="af-btn" data-variant="primary" href={signInHref({ returnTo })}>
          Sign in again
        </a>
      </div>
      <p className="auth-note">Unsaved changes on the page you were using are not kept.</p>
    </Page>
  );
}

/** `/auth/access-denied`: signed in, but not allowed there (403 `auth.forbidden`). */
export function LiveAccessDenied() {
  const reference = useSearchParams().get("ref");
  const shown = reference && /^req_[A-Za-z0-9]{1,64}$/.test(reference) ? reference : null;
  return (
    <Page panel="quiet">
      <Heading icon={<ShieldAlert size={18} />} title="You don’t have access">
        Your account is signed in, but it is not allowed to open that page. This can happen after a
        role change or when a link belongs to another organization.
      </Heading>
      <div className="auth-actions">
        <Link className="af-btn" data-variant="primary" href="/">
          Go to your workspace
        </Link>
      </div>
      {shown ? (
        <p className="auth-note">
          Reference: <span className="af-mono break-anywhere">{shown}</span>. Give it to an owner if
          you think this is wrong.
        </p>
      ) : null}
    </Page>
  );
}

/**
 * The live app's root: signed in, it opens the organization chosen last, or the page for choosing
 * one. Signed out, the frame opens the sign-in page. It shows no organization data itself.
 */
export function LiveHome() {
  return (
    <SignedIn panel="quiet">
      <OpenFirst />
    </SignedIn>
  );
}

function OpenFirst() {
  const router = useRouter();
  const [first, reload] = useRead(() => openFirst(apiClient()));
  const next = first.state === "done" ? first.data : null;
  useEffect(() => {
    if (next) router.replace(next);
  }, [next, router]);
  if (first.state === "failed")
    return <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />;
  return (
    <p className="auth-note" role="status">
      Opening your workspace…
    </p>
  );
}
