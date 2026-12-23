"use client";

import {
  ArrowLeft,
  Building2,
  ChevronRight,
  Clock,
  KeyRound,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { Alert, Badge, Button, TextField } from "@agentforge/ui/react";
import { offersSignUp, signInOptions, signUpOptions } from "@/lib/auth-providers";
import { takeInvitationToken } from "@/lib/invitation-link";
import { orgStatusNote } from "@/lib/org-status";
import { describeProblem } from "@/lib/problems";
import { slugify } from "@/lib/project-form";
import { ROLE_LABELS } from "@/preview/capabilities";
import {
  IDENTITY_PROVIDERS,
  providerScenario,
  type IdentityProviderDef,
} from "@/preview/identity-providers";
import { RESERVED_SLUGS } from "@/preview/routes";
import { usePreviewState, useStore } from "@/preview/store";
import { BRAND_PANEL, Standalone } from "@/components/workspace/gates";
import type { AuthStep } from "@/preview/auth-steps";

/**
 * Only same-site paths into the workspace are accepted as a return address after sign-in, so a
 * crafted link cannot send someone elsewhere (open redirect).
 */
export function safeReturn(value: string | null): string | null {
  if (!value) return null;
  if (!/^\/(?!\/)[A-Za-z0-9\-._~/?=&%]*$/.test(value)) return null;
  if (value.startsWith("/auth")) return null;
  return value;
}

/** Appends a validated return address to an auth path, so the destination survives every step. */
export function withReturn(path: string, ret: string | null): string {
  if (!ret) return path;
  return `${path}${path.includes("?") ? "&" : "?"}return=${encodeURIComponent(ret)}`;
}

/** Where to go after choosing an organization: the saved destination when it belongs to that organization. */
export function destinationFor(slug: string, ret: string | null): string {
  if (ret && (ret === `/${slug}` || ret.startsWith(`/${slug}/`) || ret.startsWith(`/${slug}?`)))
    return ret;
  return `/${slug}`;
}

function useReturn(): { ret: string | null; rejected: boolean } {
  const search = useSearchParams();
  const raw = search.get("return");
  const ret = safeReturn(raw);
  return { ret, rejected: raw !== null && !ret };
}

type Phase = "idle" | "redirecting" | "at-provider" | "returning" | "cancelled" | "failed";

/**
 * The identity-provider round trip, made visible. The product redirects to the provider (OIDC
 * authorization code with PKCE through the backend-for-frontend); the provider collects every
 * credential. The preview simulates the trip with buttons and never shows an input for a password,
 * code or key. No provider is configured, so nothing leaves the browser.
 */
function useHandoff(onReturn: () => void) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [provider, setProvider] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  function clear() {
    if (timer.current) clearTimeout(timer.current);
  }
  function start(name: string) {
    clear();
    setProvider(name);
    setPhase("redirecting");
    timer.current = setTimeout(() => setPhase("at-provider"), 900);
  }
  return {
    phase,
    provider,
    start,
    approve() {
      clear();
      setPhase("returning");
      timer.current = setTimeout(onReturn, 800);
    },
    cancel() {
      clear();
      setPhase("cancelled");
    },
    fail() {
      clear();
      setPhase("failed");
    },
    retry() {
      start(provider ?? "your identity provider");
    },
    reset() {
      clear();
      setPhase("idle");
    },
  };
}
type HandoffState = ReturnType<typeof useHandoff>;

function HandoffPanel({
  handoff,
  action,
  providerText,
  approveLabel,
  extra,
}: {
  handoff: HandoffState;
  action: string;
  providerText: ReactNode;
  approveLabel: string;
  extra?: ReactNode;
}) {
  const name = handoff.provider ?? "your identity provider";
  if (handoff.phase === "redirecting") {
    return (
      <div className="handoff" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>
          Opening {name} to {action}…
        </p>
        <Button variant="ghost" size="sm" onClick={handoff.cancel}>
          Cancel
        </Button>
      </div>
    );
  }
  if (handoff.phase === "at-provider") {
    return (
      <div className="provider-sample" role="group" aria-labelledby="provider-title">
        <p className="provider-label">
          <Badge tone="warning">Sample</Badge> Not a real {name} page
        </p>
        {/* No provider logo on a sample of the provider's own page: it must not look like one. */}
        <h2 id="provider-title" className="provider-title">
          {name}
        </h2>
        <p className="text-sm muted">{providerText}</p>
        <p className="text-xs subtle">
          A real provider asks for your credentials here, on its own site. This preview has no
          fields and collects nothing.
        </p>
        <div className="auth-actions">
          <Button variant="primary" onClick={handoff.approve} autoFocus>
            {approveLabel}
          </Button>
          {extra}
          <div className="auth-actions-row">
            <Button variant="secondary" size="sm" onClick={handoff.cancel}>
              Cancel at the provider
            </Button>
            <Button variant="ghost" size="sm" onClick={handoff.fail}>
              Simulate a provider error
            </Button>
          </div>
        </div>
      </div>
    );
  }
  if (handoff.phase === "returning") {
    return (
      <div className="handoff" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>Back from {name}. Checking the response…</p>
        <p className="text-xs subtle">
          The product verifies state, nonce and the code exchange on the server before it creates a
          session.
        </p>
      </div>
    );
  }
  if (handoff.phase === "cancelled") {
    return (
      <Alert
        tone="warning"
        title="Cancelled"
        actions={
          <>
            <Button variant="primary" size="sm" autoFocus onClick={handoff.retry}>
              Try {name} again
            </Button>
            <Button variant="ghost" size="sm" onClick={handoff.reset}>
              Choose another method
            </Button>
          </>
        }
      >
        Nothing was changed. You are still signed out.
      </Alert>
    );
  }
  if (handoff.phase === "failed") {
    return (
      <Alert
        tone="danger"
        title={`${name} didn’t finish`}
        actions={
          <>
            <Button variant="primary" size="sm" autoFocus onClick={handoff.retry}>
              Retry
            </Button>
            <Button variant="ghost" size="sm" onClick={handoff.reset}>
              Choose another method
            </Button>
          </>
        }
      >
        The provider returned an error (simulated). No session was created. Retrying starts a fresh,
        single-use request.
      </Alert>
    );
  }
  return null;
}

/** E-mail and password are entered at AgentForge's identity provider, which the hand-off names. */
const EMAIL_HANDOFF = "AgentForge sign-in";

function ProviderChoices({
  mode,
  verb,
  handoff,
}: {
  mode: "sign-in" | "sign-up";
  verb: string;
  handoff: HandoffState;
}) {
  // The server decides which methods exist (src/lib/auth-providers.ts); the preview picks a
  // synthetic answer with ?providers=.
  const search = useSearchParams();
  const discovery = providerScenario(search.get("providers"));
  const options = mode === "sign-up" ? signUpOptions(discovery) : signInOptions(discovery);
  const [retried, setRetried] = useState(0);
  const pick = (p: IdentityProviderDef) => handoff.start(p.label);
  if (options.none) {
    return (
      <div className="provider-choices">
        {options.none === "discovery-unavailable" ? (
          <Alert
            tone="warning"
            title="Sign-in options can’t be loaded"
            actions={
              <Button variant="secondary" size="sm" onClick={() => setRetried((n) => n + 1)}>
                Try again
              </Button>
            }
          >
            Nothing was sent. Try again in a moment.
            {retried ? " The preview is still simulating the outage." : ""}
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
  const social = IDENTITY_PROVIDERS.filter((p) => options.social.includes(p.id));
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
            <button
              key={p.id}
              type="button"
              className="provider-btn"
              data-provider={p.id}
              autoFocus={handoff.provider === p.label}
              onClick={() => pick(p)}
            >
              <ProviderMark provider={p} />
              <span>
                {verb} with {p.label}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {options.divider ? (
        <div className="auth-divider" role="separator">
          <span>or</span>
        </div>
      ) : null}
      {options.password ? (
        <button
          type="button"
          className="provider-btn provider-sso"
          autoFocus={handoff.provider === EMAIL_HANDOFF}
          onClick={() => handoff.start(EMAIL_HANDOFF)}
        >
          <Mail size={16} aria-hidden="true" />
          <span>{verb} with email</span>
        </button>
      ) : null}
      {options.sso ? (
        <button
          type="button"
          className="provider-btn provider-sso"
          autoFocus={handoff.provider === "company SSO"}
          onClick={() => handoff.start("company SSO")}
        >
          <Building2 size={16} aria-hidden="true" />
          <span>{verb} with company SSO</span>
        </button>
      ) : null}
      <p className="auth-note">
        None of these providers is connected in the preview. Each button walks through a sample
        hand-off and collects nothing.
        {options.password
          ? mode === "sign-up"
            ? " With email, you give your name and address at AgentForge’s identity provider, open the verification link it sends, and only then set a password, never on this page."
            : " With email, the password is entered at AgentForge’s identity provider, never on this page."
          : ""}
      </p>
    </div>
  );
}

/**
 * The provider's own mark, in the variant its guidelines give for the current theme, or a neutral
 * placeholder where the provider's rules do not allow the mark here. Decorative: the text names it.
 */
export function ProviderMark({
  provider,
  size = 18,
}: {
  provider: IdentityProviderDef;
  size?: number;
}) {
  if (!provider.mark)
    return (
      <span
        className="provider-mark provider-placeholder"
        aria-hidden="true"
        data-placeholder=""
        style={{ width: size, height: size }}
      />
    );
  return (
    <span className="provider-mark" aria-hidden="true" style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size local SVG; next/image adds nothing here */}
      <img src={provider.mark.dark} alt="" width={size} height={size} className="mark-on-dark" />
      {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
      <img src={provider.mark.light} alt="" width={size} height={size} className="mark-on-light" />
    </span>
  );
}

/**
 * A visible "Sample" badge at the top of every signed-out screen: the footer's preview note can be
 * out of view, and these screens must never pass for the real sign-in pages.
 */
function SampleBadge() {
  return (
    <p className="auth-sample">
      <Badge tone="warning">Sample</Badge>
    </p>
  );
}

function Heading({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="auth-heading">
      {icon ? (
        <span className="auth-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <SampleBadge />
      <h1 className="auth-title">{title}</h1>
      {children ? <p className="auth-lede">{children}</p> : null}
    </div>
  );
}

function BackTo({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="auth-back">
      <ArrowLeft size={14} aria-hidden="true" /> {children}
    </Link>
  );
}

export function AuthScreen({ step, token }: { step: AuthStep; token?: string }) {
  return (
    <Standalone panel={BRAND_PANEL[step]}>
      <Screen step={step} token={token} />
    </Standalone>
  );
}

function Screen({ step, token }: { step: AuthStep; token?: string }) {
  switch (step) {
    case "sign-in":
      return <SignIn />;
    case "sign-up":
      return <SignUp />;
    case "verify-email":
      return <VerifyEmail />;
    case "recover":
      return <Recover />;
    case "mfa":
      return <Mfa />;
    case "mfa-recovery":
      return <MfaRecovery />;
    case "invitation":
      return token ? (
        <InvitationScreen token={token} returnPath={`/auth/invitation/${token}`} />
      ) : (
        <InvitationFromFragment />
      );
    case "select-organization":
      return <SelectOrganization />;
    case "create-organization":
      return <CreateOrganization />;
    case "access-denied":
      return <AccessDenied />;
    case "session-expired":
      return <SessionExpired />;
    case "signed-out":
      return <SignedOut />;
    case "connect-provider":
      return <ConnectProvider />;
  }
}

/* Sign in and create account ------------------------------------------------------------------ */

function SignIn() {
  const router = useRouter();
  const store = useStore();
  const { session } = usePreviewState();
  const { ret, rejected } = useReturn();
  const signUpOpen = offersSignUp(providerScenario(useSearchParams().get("providers")));
  const handoff = useHandoff(() => {
    store.signIn();
    router.push(ret ?? "/auth/select-organization");
  });
  return (
    <>
      <Heading title="Sign in to AgentForge">
        Use your AgentForge account to open the web workspace.
      </Heading>
      {session.signedIn && handoff.phase === "idle" ? (
        <Alert
          tone="info"
          title="You’re already signed in"
          actions={
            <Link
              className="af-btn"
              data-variant="secondary"
              data-size="sm"
              href={ret ?? `/${session.lastOrgSlug}`}
            >
              Continue
            </Link>
          }
        >
          Signing in again replaces this preview session.
        </Alert>
      ) : null}
      {rejected ? (
        <Alert tone="warning" title="Return address ignored">
          The link asked to return somewhere outside the workspace, so you will choose an
          organization instead.
        </Alert>
      ) : null}
      {handoff.phase === "idle" ? (
        <ProviderChoices mode="sign-in" verb="Continue" handoff={handoff} />
      ) : (
        <HandoffPanel
          handoff={handoff}
          action="sign in"
          providerText="Signing in as Ada Example (ada@example.test)."
          approveLabel="Approve sign-in (sample)"
          extra={
            <Link className="af-btn" data-variant="secondary" href={withReturn("/auth/mfa", ret)}>
              Ask for a second step (sample)
            </Link>
          }
        />
      )}
      {ret ? (
        <p className="auth-note">
          After you sign in you return to <span className="af-mono break-anywhere">{ret}</span>.
        </p>
      ) : null}
      <div className="auth-links">
        {signUpOpen ? (
          <span>
            New here? <Link href={withReturn("/auth/sign-up", ret)}>Create an account</Link>
          </span>
        ) : null}
        <Link href="/auth/recover">Can’t sign in?</Link>
      </div>
    </>
  );
}

function SignUp() {
  const router = useRouter();
  const { ret } = useReturn();
  const handoff = useHandoff(() => router.push(withReturn("/auth/verify-email", ret)));
  // When the server says registration is closed, the alert above already says so; don't repeat it.
  const closed =
    signUpOptions(providerScenario(useSearchParams().get("providers"))).none ===
    "registration-closed";
  return (
    <>
      <Heading title="Create your account">
        Your account is created at the provider you choose. AgentForge receives only your verified
        name and email.
      </Heading>
      {handoff.phase === "idle" ? (
        <ProviderChoices mode="sign-up" verb="Sign up" handoff={handoff} />
      ) : (
        <HandoffPanel
          handoff={handoff}
          action="create your account"
          providerText="The provider would confirm your name and email, then send a verification link."
          approveLabel="Finish at the provider (sample)"
        />
      )}
      <p className="auth-note">
        {closed ? "" : "Registration isn’t open yet. "}This walk-through uses sample data and
        creates no account.
      </p>
      <div className="auth-links">
        <span>
          Already have an account? <Link href={withReturn("/auth/sign-in", ret)}>Sign in</Link>
        </span>
      </div>
    </>
  );
}

function VerifyEmail() {
  const store = useStore();
  const router = useRouter();
  const { ret } = useReturn();
  const [sent, setSent] = useState(0);
  return (
    <>
      <Heading icon={<Mail size={18} />} title="Check your inbox">
        A verification link would go to <strong>ada@example.test</strong>. Open it on any device to
        continue.
      </Heading>
      <p className="auth-note">
        The preview sends no email. Use the sample button to continue as if you had opened the link.
      </p>
      <div className="auth-actions">
        <Button
          variant="primary"
          onClick={() => {
            store.signIn();
            router.push(withReturn("/auth/select-organization", ret));
          }}
        >
          I opened the link (sample)
        </Button>
        <Button variant="secondary" disabled={sent >= 3} onClick={() => setSent(sent + 1)}>
          Send the link again
        </Button>
        <p className="text-sm muted" role="status" aria-live="polite">
          {sent === 0
            ? ""
            : sent >= 3
              ? "Limit reached. Wait an hour before asking again (simulated rate limit)."
              : `Sent again (simulated, ${sent} of 3).`}
        </p>
      </div>
      <div className="auth-links">
        <Link href="/auth/sign-in">Use a different account</Link>
      </div>
    </>
  );
}

function Recover() {
  const handoff = useHandoff(() => undefined);
  const done = handoff.phase === "returning";
  return (
    <>
      <BackTo href="/auth/sign-in">Sign in</BackTo>
      <Heading icon={<KeyRound size={18} />} title="Recover your account">
        Password and passkey recovery happens at your identity provider. AgentForge never resets
        credentials itself.
      </Heading>
      {done ? (
        <Alert tone="success" title="Recovery started (sample)">
          The provider would email instructions to the address on your account. Nothing was sent
          from the preview.
        </Alert>
      ) : handoff.phase === "idle" ? (
        <div className="auth-actions">
          <Button variant="primary" onClick={() => handoff.start("your identity provider")}>
            Continue to your identity provider
          </Button>
        </div>
      ) : (
        <HandoffPanel
          handoff={handoff}
          action="recover your account"
          providerText="The provider would ask which account to recover and confirm it by email."
          approveLabel="Send recovery instructions (sample)"
        />
      )}
      <p className="auth-note">
        Using company SSO? Your organization’s administrator restores access, not AgentForge.
      </p>
      <div className="auth-links">
        <Link href="/auth/mfa-recovery">Lost your second factor?</Link>
      </div>
    </>
  );
}

function Mfa() {
  const store = useStore();
  const router = useRouter();
  const { ret } = useReturn();
  const [method, setMethod] = useState<null | "key" | "app">(null);
  const [state, setState] = useState<"idle" | "waiting" | "failed">("idle");
  function start(m: "key" | "app") {
    setMethod(m);
    setState("waiting");
  }
  return (
    <>
      <Heading icon={<ShieldCheck size={18} />} title="Second sign-in step">
        Your organization requires multi-factor authentication. Your identity provider asks for it.
      </Heading>
      {state === "idle" ? (
        <div className="auth-actions">
          <Button variant="primary" onClick={() => start("key")}>
            <KeyRound size={16} aria-hidden="true" /> Use a security key or passkey (sample)
          </Button>
          <Button variant="secondary" onClick={() => start("app")}>
            <Smartphone size={16} aria-hidden="true" /> Approve in an authenticator app (sample)
          </Button>
        </div>
      ) : state === "waiting" ? (
        <div className="provider-sample" role="group" aria-labelledby="mfa-wait">
          <p className="provider-label">
            <Badge tone="warning">Sample</Badge> Not a real provider page
          </p>
          <h2 id="mfa-wait" className="provider-title">
            {method === "key" ? "Touch your security key" : "Approve the request on your phone"}
          </h2>
          <p className="text-xs subtle">
            No code is typed into AgentForge. The provider handles the second factor.
          </p>
          <div className="auth-actions-row">
            <Button
              variant="primary"
              autoFocus
              onClick={() => {
                store.signIn();
                router.push(ret ?? "/auth/select-organization");
              }}
            >
              Simulate success
            </Button>
            <Button variant="secondary" onClick={() => setState("failed")}>
              Simulate failure
            </Button>
          </div>
        </div>
      ) : (
        <Alert
          tone="danger"
          title="That didn’t work"
          actions={
            <Button size="sm" variant="primary" autoFocus onClick={() => setState("idle")}>
              Try again
            </Button>
          }
        >
          The second step was not confirmed. After several failures the provider pauses attempts for
          a while.
        </Alert>
      )}
      <div className="auth-links">
        <Link href="/auth/mfa-recovery">Lost your security key or phone?</Link>
        <Link href={withReturn("/auth/sign-in", ret)}>Cancel</Link>
      </div>
    </>
  );
}

function MfaRecovery() {
  const handoff = useHandoff(() => undefined);
  return (
    <>
      <BackTo href="/auth/sign-in">Sign in</BackTo>
      <Heading icon={<ShieldAlert size={18} />} title="Lost your second factor">
        Recovery codes are entered at the identity provider, never on an AgentForge page.
      </Heading>
      {handoff.phase === "returning" ? (
        <Alert tone="success" title="Recovery handled at the provider (sample)">
          After recovery, register a new security key or authenticator before you continue.
        </Alert>
      ) : handoff.phase === "idle" ? (
        <div className="auth-actions">
          <Button variant="primary" onClick={() => handoff.start("your identity provider")}>
            Use a recovery code at your identity provider
          </Button>
        </div>
      ) : (
        <HandoffPanel
          handoff={handoff}
          action="use a recovery code"
          providerText="The provider would ask for one of your saved recovery codes."
          approveLabel="Recovery code accepted (sample)"
        />
      )}
      <p className="auth-note">
        No recovery codes left? An owner of your organization can ask for a reviewed reset. For
        organization owners the reset includes a waiting period and a notification.
      </p>
    </>
  );
}

/* Invitation ---------------------------------------------------------------------------------- */

/**
 * `/auth/invitation#token=…`, the link form 3B will send: the token is read once from the fragment,
 * removed from the address bar at once and kept in memory only (see src/lib/invitation-link.ts).
 * The server render and the first client render show a neutral check, so hydration matches.
 */
function InvitationFromFragment() {
  const store = useStore();
  const token = useSyncExternalStore(store.subscribe, store.heldInvitationToken, () => undefined);
  useEffect(() => {
    // A link in the address bar wins over a held token; a malformed link is not replaced by one.
    const read = window.location.hash
      ? takeInvitationToken(window.location, window.history)
      : (store.heldInvitationToken() ?? null);
    store.holdInvitationToken(read);
  }, [store]);
  if (token === undefined) {
    return (
      <p className="auth-note" role="status">
        Checking the invitation link…
      </p>
    );
  }
  return <InvitationScreen token={token ?? ""} returnPath="/auth/invitation" />;
}

function InvitationScreen({ token, returnPath }: { token: string; returnPath: string }) {
  const { data, session } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const inv = data.invitations.find((i) => i.token === token);
  const org = inv ? data.organizations.find((o) => o.id === inv.orgId) : undefined;
  const already = inv
    ? data.memberships.some((m) => m.orgId === inv.orgId && m.userId === data.currentUserId)
    : false;
  const inviter = inv ? data.users.find((u) => u.id === inv.invitedBy) : undefined;

  // One state for every link that can't be used (unknown, mistyped, expired, withdrawn or already
  // used): public redemption returns 404 without saying whether the invitation exists,
  // so the screen names no organization and gives no reason.
  if (!inv || !org || inv.status !== "pending") {
    return (
      <>
        <Heading icon={<Mail size={18} />} title="This invitation can’t be used">
          The link may be mistyped, expired, withdrawn or already used. Ask the person who invited
          you to send a new one.
        </Heading>
        <div className="auth-actions">
          {session.signedIn ? (
            <Link className="af-btn" data-variant="secondary" href="/auth/select-organization">
              Your organizations
            </Link>
          ) : (
            <Link className="af-btn" data-variant="secondary" href="/auth/sign-in">
              Sign in
            </Link>
          )}
        </div>
      </>
    );
  }
  return (
    <>
      <Heading icon={<Building2 size={18} />} title={`Join ${org.name}`}>
        {inviter?.name ?? "Someone"} invited <strong>{inv.email}</strong> to join as{" "}
        <strong>{ROLE_LABELS[inv.role]}</strong>.
      </Heading>
      <p className="auth-note">
        Expires {new Date(inv.expiresAt).toISOString().slice(0, 10)}. Joining shows you {org.name}’s
        projects; nothing from your other organizations is shared with it.
      </p>
      {session.signedIn && inv.email !== data.profile.email ? (
        <Alert tone="warning" title="Different account">
          This invitation is for {inv.email}, not your account.
        </Alert>
      ) : null}
      {!session.signedIn ? (
        <div className="auth-actions">
          <Link
            className="af-btn"
            data-variant="primary"
            href={`/auth/sign-in?return=${encodeURIComponent(returnPath)}`}
          >
            Sign in to accept
          </Link>
        </div>
      ) : already ? (
        <Alert
          tone="info"
          title="You’re already a member"
          actions={
            <Link className="af-btn" data-variant="primary" data-size="sm" href={`/${org.slug}`}>
              Open {org.name}
            </Link>
          }
        >
          No need to accept again.
        </Alert>
      ) : (
        <>
          {!data.profile.emailVerified ? (
            // State S4: the API refuses to accept with `auth.forbidden`, reason `email_unverified`;
            // `Me.email_verified` says so before the person tries.
            <Alert
              tone="warning"
              title="Confirm your email address first"
              actions={
                <Link
                  className="af-btn"
                  data-variant="secondary"
                  data-size="sm"
                  href="/auth/verify-email"
                >
                  How to confirm it
                </Link>
              }
            >
              {
                describeProblem({
                  type: "about:blank",
                  title: "",
                  status: 403,
                  code: "auth.forbidden",
                  retryable: false,
                  correlation_id: "",
                  reason: "email_unverified",
                }).message
              }{" "}
              The invitation stays valid until it expires.
            </Alert>
          ) : null}
          <div className="auth-actions">
            <Button
              variant="primary"
              disabled={!data.profile.emailVerified}
              onClick={() => {
                const slug = store.acceptInvitation(inv.id);
                store.holdInvitationToken(null);
                if (slug) {
                  store.setLastOrg(slug);
                  router.push(`/${slug}`);
                }
              }}
            >
              Accept and join (simulated)
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                store.declineInvitation(inv.id);
                store.holdInvitationToken(null);
              }}
            >
              Decline
            </Button>
          </div>
        </>
      )}
    </>
  );
}

/* Organizations ------------------------------------------------------------------------------- */

function SignInFirst({ ret }: { ret: string | null }) {
  return (
    <>
      <Heading title="Sign in first">Choose or create an organization after you sign in.</Heading>
      <div className="auth-actions">
        <Link className="af-btn" data-variant="primary" href={withReturn("/auth/sign-in", ret)}>
          Sign in
        </Link>
      </div>
    </>
  );
}

function SelectOrganization() {
  const { data, session } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const { ret } = useReturn();
  const [refused, setRefused] = useState(false);
  if (!session.signedIn) return <SignInFirst ret={ret} />;
  const mine = data.memberships.flatMap((m) => {
    if (m.userId !== data.currentUserId) return [];
    const org = data.organizations.find((o) => o.id === m.orgId);
    return org ? [{ m, org }] : [];
  });
  const invites = data.invitations.filter(
    (i) => i.email === data.profile.email && i.status === "pending",
  );
  const none = mine.length === 0;
  const hasPersonal = mine.some(({ org }) => org.governance === "personal");
  const verified = data.profile.emailVerified;

  // An explicit choice only: the personal workspace is created when this button is pressed, never
  // on the person's behalf (owner decision P1, recorded in coordination records not yet published).
  function openPersonal() {
    const r = store.ensurePersonalWorkspace();
    if (!r.ok) {
      setRefused(true);
      return;
    }
    store.setLastOrg(r.slug);
    router.push(destinationFor(r.slug, ret));
  }

  return (
    <>
      <Heading title={none ? "Choose where to work" : "Choose an organization"}>
        {none
          ? "Start with a personal workspace of your own, or create an organization for a team. Nothing is created until you choose."
          : "Each organization keeps its own projects, members and billing. You can switch at any time."}
      </Heading>
      {mine.length ? (
        <ul className="org-rows" aria-label="Your organizations">
          {mine.map(({ m, org }) => (
            <li key={org.id}>
              <Link
                href={destinationFor(org.slug, ret)}
                className="org-row"
                onClick={() => store.setLastOrg(org.slug)}
              >
                <span
                  className="org-avatar"
                  data-kind={org.governance === "personal" ? "personal" : undefined}
                  aria-hidden="true"
                >
                  {org.governance === "personal" ? <UserRound size={16} /> : org.name.slice(0, 1)}
                </span>
                <span className="org-row-text">
                  <span className="org-row-name">{org.name}</span>
                  <span className="org-row-meta">
                    {org.governance === "personal" ? "Personal · only you" : ROLE_LABELS[m.role]} ·{" "}
                    {data.plans.find((p) => p.id === org.planId)?.name ?? "Unknown"} plan
                    {orgStatusNote(org.status)}
                  </span>
                </span>
                <ChevronRight size={16} aria-hidden="true" className="org-row-chevron" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {invites.length ? (
        <section className="org-section" aria-labelledby="org-invites">
          <h2 id="org-invites" className="org-section-title">
            Invitations
          </h2>
          <ul className="org-rows">
            {invites.map((i) => {
              const o = data.organizations.find((x) => x.id === i.orgId);
              return (
                <li key={i.id}>
                  <Link href={`/auth/invitation/${i.token ?? ""}`} className="org-row">
                    <span className="org-avatar" data-invite="" aria-hidden="true">
                      {(o?.name ?? "?").slice(0, 1)}
                    </span>
                    <span className="org-row-text">
                      <span className="org-row-name">{o?.name ?? "Organization"}</span>
                      <span className="org-row-meta">
                        Invited as {ROLE_LABELS[i.role]} · Review invitation
                      </span>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" className="org-row-chevron" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <section className="org-section" aria-labelledby="org-start">
        <h2 id="org-start" className="org-section-title">
          {none ? "Start" : "Start something new"}
        </h2>
        <ul className="org-rows">
          {!hasPersonal ? (
            <li>
              <button
                type="button"
                className="org-row"
                onClick={openPersonal}
                disabled={!verified}
                aria-describedby="org-personal-meta"
              >
                <span className="org-avatar" data-kind="personal" aria-hidden="true">
                  <UserRound size={16} />
                </span>
                <span className="org-row-text">
                  <span className="org-row-name">Create your personal workspace</span>
                  <span id="org-personal-meta" className="org-row-meta">
                    {verified
                      ? "Only you work there; nobody can be invited. You can turn it into an organization later, for good."
                      : "Confirm your email address first. The link is in the message we sent you."}
                  </span>
                </span>
                <ChevronRight size={16} aria-hidden="true" className="org-row-chevron" />
              </button>
            </li>
          ) : null}
          <li>
            <Link href={withReturn("/auth/create-organization", ret)} className="org-row">
              <span className="org-avatar" data-kind="organization" aria-hidden="true">
                <Building2 size={16} />
              </span>
              <span className="org-row-text">
                <span className="org-row-name">Create an organization</span>
                <span className="org-row-meta">
                  For a team: invite people, give them roles, share projects.
                </span>
              </span>
              <ChevronRight size={16} aria-hidden="true" className="org-row-chevron" />
            </Link>
          </li>
        </ul>
        {refused ? (
          <Alert tone="warning" title="Confirm your email address first">
            A personal workspace needs a confirmed address. Open the link in the message we sent
            you, then try again.
          </Alert>
        ) : null}
      </section>
    </>
  );
}

function CreateOrganization() {
  const { data, session } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const { ret } = useReturn();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; slug?: string }>({});
  const back = withReturn("/auth/select-organization", ret);
  if (!session.signedIn) return <SignInFirst ret={ret} />;

  function onCreate(e: FormEvent) {
    e.preventDefault();
    const errs: typeof errors = {};
    const n = name.trim();
    if (n.length < 2 || n.length > 60) errs.name = "Use 2 to 60 characters.";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length < 3 || slug.length > 40)
      errs.slug = "Use 3 to 40 lowercase letters, numbers and single hyphens.";
    else if (
      (RESERVED_SLUGS as readonly string[]).includes(slug) ||
      data.organizations.some((o) => o.slug === slug)
    )
      errs.slug = "This address is taken. Choose another.";
    setErrors(errs);
    const firstErr = Object.keys(errs)[0];
    if (firstErr) {
      document.getElementById(`org-${firstErr}`)?.focus();
      return;
    }
    store.createOrganization(n, slug);
    store.setLastOrg(slug);
    router.push(`/${slug}`);
  }

  return (
    <>
      <BackTo href={back}>Organizations</BackTo>
      <Heading title="Create an organization">
        An organization holds projects, members and billing. You become its owner.
      </Heading>
      <form onSubmit={onCreate} noValidate className="auth-form">
        <TextField
          id="org-name"
          label="Organization name"
          value={name}
          error={errors.name}
          autoComplete="organization"
          onChange={(e) => {
            setName(e.target.value);
            if (!touched) setSlug(slugify(e.target.value));
          }}
        />
        <TextField
          id="org-slug"
          label="Address"
          hint={`Your workspace will be at /${slug || "your-name"}.`}
          mono
          value={slug}
          error={errors.slug}
          autoComplete="off"
          onChange={(e) => {
            setTouched(true);
            setSlug(e.target.value);
          }}
        />
        <p className="auth-note">Starts on the Free plan. Created in this preview only.</p>
        <div className="auth-actions-row">
          <Button type="submit" variant="primary">
            Create organization
          </Button>
          <Link className="af-btn" data-variant="ghost" href={back}>
            Cancel
          </Link>
        </div>
      </form>
    </>
  );
}

/* Session states ------------------------------------------------------------------------------ */

function AccessDenied() {
  const { session } = usePreviewState();
  return (
    <>
      <Heading icon={<ShieldAlert size={18} />} title="You don’t have access">
        Your account is signed in, but it is not allowed to open that page. This can happen after a
        role change or when a link belongs to another organization.
      </Heading>
      <div className="auth-actions">
        <Link className="af-btn" data-variant="primary" href="/auth/select-organization">
          Choose an organization
        </Link>
        <Link className="af-btn" data-variant="secondary" href={`/${session.lastOrgSlug}`}>
          Go to your workspace
        </Link>
      </div>
      <p className="auth-note">
        Reference: corr_sample_0403 (sample). Give it to an owner if you think this is wrong.
      </p>
    </>
  );
}

function SessionExpired() {
  const { ret } = useReturn();
  return (
    <>
      <Heading icon={<Clock size={18} />} title="Your session expired">
        For your security you were signed out after a period without activity. Sign in again to
        continue where you were.
      </Heading>
      <div className="auth-actions">
        <Link className="af-btn" data-variant="primary" href={withReturn("/auth/sign-in", ret)}>
          Sign in again
        </Link>
      </div>
      <p className="auth-note">Unsaved changes on the page you were using are not kept.</p>
    </>
  );
}

function SignedOut() {
  const { session } = usePreviewState();
  const store = useStore();
  return (
    <>
      <Heading icon={<LogOut size={18} />} title="You’re signed out">
        {session.signedIn
          ? "This is the screen you see after signing out."
          : "Your session ended on this device. Other devices stay signed in until you sign out there or revoke them."}
      </Heading>
      {session.signedIn ? (
        <Alert
          tone="info"
          title="Preview: you’re still signed in"
          actions={
            <Button size="sm" variant="secondary" onClick={() => store.signOut()}>
              Sign out now (simulated)
            </Button>
          }
        >
          You opened this screen from the preview controls.
        </Alert>
      ) : null}
      <div className="auth-actions">
        <Link className="af-btn" data-variant="primary" href="/auth/sign-in">
          Sign in again
        </Link>
      </div>
    </>
  );
}

/* Connect a sign-in method -------------------------------------------------------------------- */

/**
 * What the realm asks each provider for (customer-realm.json defaultScope): GitHub `read:user
 * user:email`, Google `openid email profile`. Neither gives access to the provider's other data.
 */
const CONNECT_COPY: Record<IdentityProviderDef["id"], { shared: string; notShared: string }> = {
  github: {
    shared: "Your GitHub profile and email addresses",
    notShared: "AgentForge gets no access to your repositories this way.",
  },
  google: {
    shared: "Your name, email address and profile picture",
    notShared: "AgentForge gets no access to your Gmail, Drive or Calendar this way.",
  },
};

/**
 * Adding GitHub or Google as another way to sign in, for someone already signed in. The identity
 * provider shows this page in the product (Keycloak's link-idp-action, which is given neither the
 * username nor the address, so the summary names neither); the preview's hand-off is a labelled
 * sample that contacts no provider.
 */
function ConnectProvider() {
  const router = useRouter();
  const { ret } = useReturn();
  const asked = useSearchParams().get("provider");
  const provider = IDENTITY_PROVIDERS.find((p) => p.id === asked) ?? IDENTITY_PROVIDERS[0]!;
  const name = provider.label;
  const copy = CONNECT_COPY[provider.id];
  const [outcome, setOutcome] = useState<"idle" | "connected" | "cancelled" | "failed">("idle");
  const handoff = useHandoff(() => setOutcome("connected"));
  const back = ret ?? "/auth/select-organization";
  const atProvider = handoff.phase === "redirecting" || handoff.phase === "at-provider";

  if (handoff.phase === "returning" && outcome === "idle") {
    return (
      <div className="handoff" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>Back from {name}. Checking the response…</p>
      </div>
    );
  }
  return (
    <>
      <div className="auth-heading">
        {/* The provider's mark alone: AgentForge's mark is never paired with a third-party logo
            (docs/design/brand-guidelines.md). */}
        <div className="link-marks" aria-hidden="true">
          <span className="link-mark">
            <ProviderMark provider={provider} size={26} />
          </span>
        </div>
        <SampleBadge />
        <h1 className="auth-title">Connect {name}</h1>
        <p className="auth-lede">
          Sign in to AgentForge with {name}, as well as the way you sign in now.
        </p>
      </div>

      {outcome === "connected" ? (
        <Alert
          tone="success"
          title={`${name} connected (sample)`}
          actions={
            <Button variant="primary" size="sm" autoFocus onClick={() => router.push(back)}>
              Continue
            </Button>
          }
        >
          Next time you can sign in with {name} or with your current method.
        </Alert>
      ) : outcome === "cancelled" || outcome === "failed" ? (
        <Alert
          tone={outcome === "failed" ? "danger" : "warning"}
          title={outcome === "failed" ? `${name} didn’t finish` : "Not connected"}
          actions={
            <>
              <Button
                variant="primary"
                size="sm"
                autoFocus
                onClick={() => {
                  setOutcome("idle");
                  handoff.start(name);
                }}
              >
                Try again
              </Button>
              <Button variant="ghost" size="sm" onClick={() => router.push(back)}>
                Back
              </Button>
            </>
          }
        >
          {outcome === "failed"
            ? "The provider returned an error (simulated). Nothing was connected."
            : "Nothing was connected. You still sign in the way you did before."}
        </Alert>
      ) : atProvider ? (
        <HandoffPanel
          handoff={{
            ...handoff,
            cancel() {
              handoff.reset();
              setOutcome("cancelled");
            },
            fail() {
              handoff.reset();
              setOutcome("failed");
            },
          }}
          action="connect it to AgentForge"
          providerText={`${name} would ask you to sign in, then to let AgentForge see ${copy.shared.replace(/^Your/, "your")}.`}
          approveLabel="Allow (sample)"
        />
      ) : (
        <>
          <dl className="link-summary">
            <div>
              <dt>{name} account</dt>
              <dd>You choose it on {name}’s own page</dd>
            </div>
            <div>
              <dt>Shared with AgentForge</dt>
              <dd>{copy.shared}</dd>
            </div>
          </dl>
          <p className="link-note">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>{copy.notShared}</span>
          </p>
          <div className="auth-actions">
            <Button variant="primary" onClick={() => handoff.start(name)}>
              Continue to {name}
            </Button>
            <Button variant="ghost" onClick={() => router.push(back)}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </>
  );
}
