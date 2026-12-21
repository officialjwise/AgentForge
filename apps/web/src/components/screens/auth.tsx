"use client";

import { ArrowLeft, Building2, Clock, KeyRound, LogIn, LogOut, Mail, ShieldAlert, ShieldCheck, Smartphone, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Badge, Button, EmptyState, TextField } from "@agentforge/ui/react";
import { slugify } from "@/lib/project-form";
import { ROLE_LABELS } from "@/preview/capabilities";
import { RESERVED_SLUGS } from "@/preview/routes";
import { usePreviewState, useStore } from "@/preview/store";
import { Standalone } from "@/components/workspace/gates";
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

type Handoff = "idle" | "redirecting" | "at-provider" | "returning" | "cancelled";

/**
 * The identity-provider round trip, made visible. The product redirects to the provider (OIDC
 * authorization code with PKCE through the backend-for-frontend, 3B/11A); the provider collects
 * every credential. The preview simulates the trip with buttons and never shows an input for a
 * password, code or key.
 */
function useHandoff(onReturn: () => void) {
  const [state, setState] = useState<Handoff>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return {
    state,
    start() {
      setState("redirecting");
      timer.current = setTimeout(() => setState("at-provider"), 900);
    },
    approve() {
      setState("returning");
      timer.current = setTimeout(onReturn, 800);
    },
    cancel() {
      if (timer.current) clearTimeout(timer.current);
      setState("cancelled");
    },
    reset() {
      setState("idle");
    },
  };
}

function HandoffPanel({ handoff, action, providerText, approveLabel, approveIcon }: { handoff: ReturnType<typeof useHandoff>; action: string; providerText: ReactNode; approveLabel: string; approveIcon?: ReactNode }) {
  if (handoff.state === "redirecting") {
    return (
      <div className="handoff" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>Opening the identity provider to {action}…</p>
        <Button variant="ghost" onClick={handoff.cancel}>Cancel</Button>
      </div>
    );
  }
  if (handoff.state === "at-provider") {
    return (
      <div className="provider-sample" role="group" aria-labelledby="provider-title">
        <p className="provider-label"><Badge tone="warning">Sample identity provider</Badge> Not a real sign-in page</p>
        <h2 id="provider-title" className="af-panel-title">Sample identity provider</h2>
        <p className="text-sm muted">{providerText}</p>
        <p className="text-xs subtle">A real provider asks for your credentials here, on its own site. This preview has no fields and collects nothing.</p>
        <div className="auth-actions">
          <Button variant="primary" onClick={handoff.approve} autoFocus>{approveIcon}{approveLabel}</Button>
          <Button variant="secondary" onClick={handoff.cancel}>Cancel at the provider</Button>
        </div>
      </div>
    );
  }
  if (handoff.state === "returning") {
    return (
      <div className="handoff" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>Back from the identity provider. Checking the response…</p>
        <p className="text-xs subtle">The product verifies state, nonce and the code exchange on the server before creating a session.</p>
      </div>
    );
  }
  if (handoff.state === "cancelled") {
    return (
      <Alert tone="warning" title="Cancelled" actions={<Button variant="primary" size="sm" onClick={handoff.reset}>Try again</Button>}>
        Nothing was changed. You are still signed out.
      </Alert>
    );
  }
  return null;
}

function Heading({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="auth-heading">
      <span className="af-empty-icon" aria-hidden="true">{icon}</span>
      <h1 className="auth-title">{title}</h1>
      {children ? <p className="auth-lede">{children}</p> : null}
    </div>
  );
}

export function AuthScreen({ step, token }: { step: AuthStep; token?: string }) {
  return (
    <Standalone>
      <Screen step={step} token={token} />
      <nav aria-label="Preview" className="auth-preview-nav">
        <Link href="/northwind" className="text-sm"><ArrowLeft size={14} aria-hidden="true" /> Back to the workspace preview</Link>
      </nav>
    </Standalone>
  );
}

function Screen({ step, token }: { step: AuthStep; token?: string }) {
  switch (step) {
    case "sign-in": return <SignIn />;
    case "sign-up": return <SignUp />;
    case "verify-email": return <VerifyEmail />;
    case "recover": return <Recover />;
    case "mfa": return <Mfa />;
    case "mfa-recovery": return <MfaRecovery />;
    case "invitation": return <InvitationScreen token={token ?? ""} />;
    case "select-organization": return <SelectOrganization />;
    case "access-denied": return <AccessDenied />;
    case "session-expired": return <SessionExpired />;
    case "signed-out": return <SignedOut />;
  }
}

/* Sign in ----------------------------------------------------------------------------------- */

function SignIn() {
  const router = useRouter();
  const store = useStore();
  const search = useSearchParams();
  const { session } = usePreviewState();
  const ret = safeReturn(search.get("return"));
  const rejected = search.get("return") !== null && !ret;
  const handoff = useHandoff(() => {
    store.signIn();
    router.push(ret ?? "/auth/select-organization");
  });
  return (
    <>
      <Heading icon={<LogIn size={22} />} title="Sign in to AgentForge">
        One account for the web workspace, the CLI, the extension and the IDE.
      </Heading>
      {session.signedIn && handoff.state === "idle" ? <Alert tone="info" title="You are already signed in" actions={<Link className="af-btn" data-variant="secondary" data-size="sm" href={ret ?? `/${session.lastOrgSlug}`}>Continue</Link>}>Signing in again replaces this preview session.</Alert> : null}
      {rejected ? <Alert tone="warning" title="Return address ignored">The link asked to return somewhere outside the workspace, so you will go to your organizations instead.</Alert> : null}
      {handoff.state === "idle" ? (
        <div className="auth-actions stack-sm">
          <Button variant="primary" onClick={handoff.start}>Continue with your identity provider</Button>
          <Button variant="secondary" onClick={handoff.start}><Building2 size={16} aria-hidden="true" /> Continue with company SSO</Button>
          {ret ? <p className="text-xs subtle">After sign-in you return to <span className="af-mono break-anywhere">{ret}</span>.</p> : null}
        </div>
      ) : (
        <HandoffPanel handoff={handoff} action="sign in" providerText="Signing in as Ada Example (ada@example.test). In the product, your provider may also ask for a second factor." approveLabel="Approve sign-in (sample)" />
      )}
      <div className="auth-links">
        <Link href="/auth/sign-up">Create an account</Link>
        <Link href="/auth/recover">Can’t sign in?</Link>
        <Link href="/auth/mfa">Preview the second step</Link>
      </div>
    </>
  );
}

function SignUp() {
  const router = useRouter();
  const handoff = useHandoff(() => router.push("/auth/verify-email"));
  return (
    <>
      <Heading icon={<UserPlus size={22} />} title="Create your account">
        Accounts are created at the identity provider. AgentForge receives only your verified name and email.
      </Heading>
      <Alert tone="info" title="Registration is not open">There is no live sign-up yet. This walk-through shows the steps with sample data; no account is created.</Alert>
      {handoff.state === "idle" ? (
        <div className="auth-actions"><Button variant="primary" onClick={handoff.start}>Create an account at the identity provider (sample)</Button></div>
      ) : (
        <HandoffPanel handoff={handoff} action="create your account" providerText="The provider would collect your name, email and a password or passkey, then send a verification email." approveLabel="Finish at the provider (sample)" />
      )}
      <div className="auth-links"><Link href="/auth/sign-in">Already have an account? Sign in</Link></div>
    </>
  );
}

function VerifyEmail() {
  const store = useStore();
  const router = useRouter();
  const [sent, setSent] = useState(0);
  return (
    <>
      <Heading icon={<Mail size={22} />} title="Check your inbox">
        A verification link would go to <strong>ada@example.test</strong>. Open it on any device to continue.
      </Heading>
      <Alert tone="info" title="No email is sent">The preview sends nothing. Use the sample button to continue as if you had clicked the link.</Alert>
      <div className="auth-actions stack-sm">
        <Button variant="primary" onClick={() => { store.signIn(); router.push("/auth/select-organization?first=1"); }}>I opened the link (sample)</Button>
        <Button variant="secondary" disabled={sent >= 3} onClick={() => setSent(sent + 1)}>Send the link again</Button>
        <p className="text-sm muted" role="status" aria-live="polite">{sent === 0 ? "" : sent >= 3 ? "Limit reached: wait an hour before asking again (simulated rate limit)." : `Sent again (simulated, ${sent} of 3).`}</p>
      </div>
      <div className="auth-links"><Link href="/auth/sign-in">Use a different account</Link></div>
    </>
  );
}

function Recover() {
  const handoff = useHandoff(() => undefined);
  const done = handoff.state === "returning";
  return (
    <>
      <Heading icon={<KeyRound size={22} />} title="Recover your account">
        Password and passkey recovery happens at your identity provider. AgentForge never resets credentials itself.
      </Heading>
      {done ? (
        <Alert tone="success" title="Recovery started (sample)">The provider would email recovery instructions to the address on your account. Nothing was sent from the preview.</Alert>
      ) : handoff.state === "idle" ? (
        <div className="auth-actions"><Button variant="primary" onClick={handoff.start}>Continue to the identity provider</Button></div>
      ) : (
        <HandoffPanel handoff={handoff} action="recover your account" providerText="The provider would ask which account to recover and confirm it by email." approveLabel="Send recovery instructions (sample)" />
      )}
      <p className="text-sm muted">Using company SSO? Your organization’s administrator recovers access, not AgentForge.</p>
      <div className="auth-links"><Link href="/auth/sign-in">Back to sign in</Link><Link href="/auth/mfa-recovery">Lost your second factor?</Link></div>
    </>
  );
}

function Mfa() {
  const store = useStore();
  const router = useRouter();
  const [method, setMethod] = useState<null | "key" | "app">(null);
  const [state, setState] = useState<"idle" | "waiting" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  function start(m: "key" | "app") {
    setMethod(m);
    setState("waiting");
  }
  return (
    <>
      <Heading icon={<ShieldCheck size={22} />} title="Second sign-in step">
        Your organization requires multi-factor authentication. Your identity provider asks for it.
      </Heading>
      {state === "idle" ? (
        <div className="auth-actions stack-sm">
          <Button variant="primary" onClick={() => start("key")}><KeyRound size={16} aria-hidden="true" /> Use a security key or passkey (sample)</Button>
          <Button variant="secondary" onClick={() => start("app")}><Smartphone size={16} aria-hidden="true" /> Approve in an authenticator app (sample)</Button>
        </div>
      ) : state === "waiting" ? (
        <div className="provider-sample" role="group" aria-labelledby="mfa-wait">
          <p className="provider-label"><Badge tone="warning">Sample identity provider</Badge></p>
          <h2 id="mfa-wait" className="af-panel-title">{method === "key" ? "Touch your security key" : "Approve the request on your phone"}</h2>
          <p className="text-xs subtle">No code is typed into AgentForge. The provider handles the second factor.</p>
          <div className="auth-actions">
            <Button variant="primary" autoFocus onClick={() => { store.signIn(); router.push("/auth/select-organization"); }}>Simulate success</Button>
            <Button variant="secondary" onClick={() => setState("failed")}>Simulate failure</Button>
          </div>
        </div>
      ) : (
        <Alert tone="danger" title="That didn't work" actions={<Button size="sm" variant="primary" onClick={() => setState("idle")}>Try again</Button>}>The second step was not confirmed. After several failures the provider pauses attempts for a while.</Alert>
      )}
      <div className="auth-links"><Link href="/auth/mfa-recovery">Lost your security key or phone?</Link><Link href="/auth/sign-in">Cancel</Link></div>
    </>
  );
}

function MfaRecovery() {
  const handoff = useHandoff(() => undefined);
  return (
    <>
      <Heading icon={<ShieldAlert size={22} />} title="Lost your second factor">
        Recovery codes are entered at the identity provider, never on an AgentForge page.
      </Heading>
      {handoff.state === "returning" ? (
        <Alert tone="success" title="Recovery handled at the provider (sample)">After recovery, register a new security key or authenticator before you continue.</Alert>
      ) : handoff.state === "idle" ? (
        <div className="auth-actions"><Button variant="primary" onClick={handoff.start}>Use a recovery code at the identity provider</Button></div>
      ) : (
        <HandoffPanel handoff={handoff} action="use a recovery code" providerText="The provider would ask for one of your saved recovery codes." approveLabel="Recovery code accepted (sample)" />
      )}
      <p className="text-sm muted">No recovery codes left? An owner of your organization can ask for a reviewed reset. For organization owners the reset includes a waiting period and a notification.</p>
      <div className="auth-links"><Link href="/auth/sign-in">Back to sign in</Link></div>
    </>
  );
}

/* Invitation -------------------------------------------------------------------------------- */

function InvitationScreen({ token }: { token: string }) {
  const { data, session } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const inv = data.invitations.find((i) => i.token === token);
  const org = inv ? data.organizations.find((o) => o.id === inv.orgId) : undefined;
  const already = inv ? data.memberships.some((m) => m.orgId === inv.orgId && m.userId === data.currentUserId) : false;
  const inviter = inv ? data.users.find((u) => u.id === inv.invitedBy) : undefined;

  if (!inv || !org) {
    return (
      <EmptyState headingLevel={1} icon={<Mail size={22} />} title="This invitation link isn't valid" actions={<Link className="af-btn" data-variant="secondary" href="/auth/sign-in">Sign in</Link>}>
        It may be mistyped, or it was replaced by a newer invitation. Ask the person who invited you to send it again.
      </EmptyState>
    );
  }
  if (inv.status !== "pending") {
    return (
      <EmptyState headingLevel={1} icon={<Mail size={22} />} title={inv.status === "accepted" ? `You already joined ${org.name}` : inv.status === "expired" ? "This invitation expired" : "This invitation was withdrawn"}
        actions={inv.status === "accepted" ? <Link className="af-btn" data-variant="primary" href={`/${org.slug}`}>Open {org.name}</Link> : <Link className="af-btn" data-variant="secondary" href="/account/organizations">Your organizations</Link>}>
        {inv.status === "accepted" ? "Open the organization from your list." : "Ask the organization to invite you again."}
      </EmptyState>
    );
  }
  return (
    <>
      <Heading icon={<Building2 size={22} />} title={`Join ${org.name}`}>
        {inviter?.name ?? "Someone"} invited <strong>{inv.email}</strong> to join as <strong>{ROLE_LABELS[inv.role]}</strong>.
      </Heading>
      <p className="text-sm muted" style={{ textAlign: "center" }}>Expires {new Date(inv.expiresAt).toISOString().slice(0, 10)}. Joining shows you {org.name}’s projects; nothing from your other organizations is shared with it.</p>
      {!session.signedIn ? (
        <div className="auth-actions"><Link className="af-btn" data-variant="primary" href={`/auth/sign-in?return=${encodeURIComponent(`/auth/invitation/${token}`)}`}>Sign in to accept</Link></div>
      ) : already ? (
        <Alert tone="info" title="You are already a member" actions={<Link className="af-btn" data-variant="primary" data-size="sm" href={`/${org.slug}`}>Open {org.name}</Link>}>No need to accept again.</Alert>
      ) : (
        <div className="auth-actions">
          <Button variant="primary" onClick={() => { const slug = store.acceptInvitation(inv.id); if (slug) { store.setLastOrg(slug); router.push(`/${slug}`); } }}>Accept and join (simulated)</Button>
          <Button variant="secondary" onClick={() => store.declineInvitation(inv.id)}>Decline</Button>
        </div>
      )}
      {session.signedIn && inv.email !== data.profile.email ? <Alert tone="warning" title="Different account">This invitation is for {inv.email}, not your account.</Alert> : null}
    </>
  );
}

/* Organizations ----------------------------------------------------------------------------- */

function SelectOrganization() {
  const { data, session } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const search = useSearchParams();
  const first = search.get("first") === "1";
  const [creating, setCreating] = useState(first);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; slug?: string }>({});

  if (!session.signedIn) {
    return (
      <EmptyState headingLevel={1} icon={<LogIn size={22} />} title="Sign in first" actions={<Link className="af-btn" data-variant="primary" href="/auth/sign-in">Sign in</Link>}>
        Choose an organization after you sign in.
      </EmptyState>
    );
  }
  const mine = data.memberships.filter((m) => m.userId === data.currentUserId).map((m) => ({ m, org: data.organizations.find((o) => o.id === m.orgId)! })).filter((x) => x.org);
  const invites = data.invitations.filter((i) => i.email === data.profile.email && i.status === "pending");

  function onCreate(e: FormEvent) {
    e.preventDefault();
    const errs: typeof errors = {};
    const n = name.trim();
    if (n.length < 2 || n.length > 60) errs.name = "An organization name is 2 to 60 characters.";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length < 3 || slug.length > 40) errs.slug = "Use 3 to 40 lowercase letters, numbers and single hyphens.";
    else if ((RESERVED_SLUGS as readonly string[]).includes(slug) || data.organizations.some((o) => o.slug === slug)) errs.slug = "This address is taken. Choose another.";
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
      <Heading icon={<Building2 size={22} />} title={creating && mine.length === 0 ? "Create your organization" : "Choose an organization"}>
        Each organization keeps its own projects, members and billing. You can switch at any time.
      </Heading>
      {mine.length ? (
        <ul className="org-choice-list">
          {mine.map(({ m, org }) => (
            <li key={org.id}>
              <Link href={`/${org.slug}`} className="org-choice" onClick={() => store.setLastOrg(org.slug)}>
                <span className="org-choice-name">{org.name}</span>
                <span className="text-xs muted">{ROLE_LABELS[m.role]} · {data.plans.find((p) => p.id === org.planId)?.name} plan</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {invites.length ? (
        <div className="stack-sm">
          <p className="text-sm font-medium" style={{ margin: 0 }}>Invitations</p>
          {invites.map((i) => <Link key={i.id} href={`/auth/invitation/${i.token ?? ""}`} className="org-choice"><span className="org-choice-name">{data.organizations.find((o) => o.id === i.orgId)?.name}</span><span className="text-xs muted">Invited as {ROLE_LABELS[i.role]} · review</span></Link>)}
        </div>
      ) : null}
      {creating ? (
        <form onSubmit={onCreate} noValidate className="stack-sm auth-form">
          <TextField id="org-name" label="Organization name" value={name} error={errors.name} autoComplete="organization" onChange={(e) => { setName(e.target.value); if (!touched) setSlug(slugify(e.target.value)); }} />
          <TextField id="org-slug" label="Address" hint={`Your workspace will be at /${slug || "your-name"}.`} mono value={slug} error={errors.slug} autoComplete="off" onChange={(e) => { setTouched(true); setSlug(e.target.value); }} />
          <p className="text-xs subtle" style={{ margin: 0 }}>Starts on the Free plan. Created in this preview only.</p>
          <div className="auth-actions">
            <Button type="submit" variant="primary">Create organization</Button>
            {mine.length ? <Button variant="ghost" onClick={() => setCreating(false)}>Cancel</Button> : null}
          </div>
        </form>
      ) : (
        <div className="auth-actions"><Button variant="secondary" onClick={() => setCreating(true)}>Create a new organization</Button></div>
      )}
    </>
  );
}

function AccessDenied() {
  const { session } = usePreviewState();
  return (
    <>
      <Heading icon={<ShieldAlert size={22} />} title="You don't have access">
        Your account is signed in, but it is not allowed to open that page. This can happen after a role change or when a link belongs to another organization.
      </Heading>
      <div className="auth-actions stack-sm">
        <Link className="af-btn" data-variant="primary" href="/auth/select-organization">Choose an organization</Link>
        <Link className="af-btn" data-variant="secondary" href={`/${session.lastOrgSlug}`}>Go to your workspace</Link>
      </div>
      <p className="text-xs subtle" style={{ textAlign: "center" }}>Reference: correlation ID corr_sample_0403 (sample). Give it to an owner if you think this is wrong.</p>
    </>
  );
}

function SessionExpired() {
  const search = useSearchParams();
  const ret = safeReturn(search.get("return"));
  return (
    <>
      <Heading icon={<Clock size={22} />} title="Your session expired">
        For your security you were signed out after a period without activity. Sign in again to continue where you were.
      </Heading>
      <div className="auth-actions"><Link className="af-btn" data-variant="primary" href={`/auth/sign-in${ret ? `?return=${encodeURIComponent(ret)}` : ""}`}>Sign in again</Link></div>
      <p className="text-sm muted" style={{ textAlign: "center" }}>Unsaved changes on the page you were using are not kept.</p>
    </>
  );
}

function SignedOut() {
  const { session } = usePreviewState();
  const store = useStore();
  return (
    <>
      <Heading icon={<LogOut size={22} />} title="You're signed out">
        {session.signedIn ? "This is the screen you see after signing out." : "Your session ended on this device. Other devices stay signed in until you sign out there or revoke them."}
      </Heading>
      {session.signedIn ? <Alert tone="info" title="Preview: you are still signed in" actions={<Button size="sm" variant="secondary" onClick={() => store.signOut()}>Sign out now (simulated)</Button>}>You opened this screen from the preview controls.</Alert> : null}
      <div className="auth-actions"><Link className="af-btn" data-variant="primary" href="/auth/sign-in">Sign in again</Link></div>
    </>
  );
}
