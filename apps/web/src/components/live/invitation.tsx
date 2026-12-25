"use client";

import { Building2, Mail } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { Alert, Button } from "@agentforge/ui/react";
import { getMe, rememberOrganization, type InvitationOffer } from "@/api/account";
import { readSession, signInHref, type Session } from "@/api/auth";
import { apiClient } from "@/api/client";
import { invitedHere, lookupInvitation, pendingInvitation } from "@/api/invitations";
import { SELECT_ORGANIZATION, type Organization } from "@/api/organizations";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { takeInvitationToken } from "@/lib/invitation-link";
import { describeProblem } from "@/lib/problems";
import { ORG_ROLE_LABELS } from "@/lib/roles";
import { Heading, Page } from "./layout";
import { LiveProblem, useInvitationDecision, useRead } from "./settings/shared";

/**
 * `/auth/invitation` in the live app: the page an invitation's email links to
 * (`/auth/invitation#token=…`). The token is read from the fragment once, removed from the address
 * bar at once, kept in memory for this page load and sent once, in a request body, to
 * `lookupInvitation`. The API then remembers the invitation in a short-lived cookie, so somebody who
 * signs in to accept it comes back to it from the root (`pendingInvitation`), and the answer goes
 * by the invitation's ID. Every link that can't be used shows the same state, without a reason.
 */

let taken: { token: string | null } | undefined;

/** The link's token, taken from the fragment the first time it is asked for in this page load. */
function readLinkToken(): string | null {
  if (window.location.hash || taken === undefined)
    taken = { token: takeInvitationToken(window.location, window.history) };
  return taken.token;
}

/** Forgets the token taken from a link, as a new page load does. */
export function forgetInvitationLinkToken(): void {
  taken = undefined;
}

const noSubscription = () => () => {};

/** Undefined while the page is rendered on the server or hydrated: the fragment is read after. */
function useLinkToken(): string | null | undefined {
  return useSyncExternalStore(noSubscription, readLinkToken, () => undefined);
}

export function LiveInvitation() {
  const token = useLinkToken();
  return (
    <Page panel="organization">
      {token === undefined ? (
        <p className="auth-note" role="status">
          Checking the invitation link…
        </p>
      ) : (
        <WithSession token={token} />
      )}
    </Page>
  );
}

function WithSession({ token }: { token: string | null }) {
  const [read, reload] = useRead(() => readSession(apiClient()));
  if (read.state === "loading")
    return (
      <p className="auth-note" role="status">
        Checking the invitation link…
      </p>
    );
  const signedOut = read.state === "failed" && describeProblem(read.problem).state === "sign_in";
  if (read.state === "failed" && !signedOut)
    return <LiveProblem problem={read.problem} retryAfter={read.retryAfter} onRetry={reload} />;
  const session = read.state === "done" ? read.data : null;
  // Without a link and without a session there is nothing to look up.
  if (token === null && session === null) return <Unusable signedIn={false} />;
  return <Invitation token={token} session={session} />;
}

/** One state for every link that can't be used: unknown, mistyped, expired, withdrawn or used. */
function Unusable({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <Heading icon={<Mail size={18} />} title="This invitation can’t be used">
        The link may be mistyped, expired, withdrawn or already used. Ask the person who invited you
        to send a new one.
      </Heading>
      <div className="auth-actions">
        {signedIn ? (
          <Link className="af-btn" data-variant="secondary" href={SELECT_ORGANIZATION}>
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

function Invitation({ token, session }: { token: string | null; session: Session | null }) {
  const [offer, reload] = useRead(() =>
    token !== null ? lookupInvitation(apiClient(), token) : pendingInvitation(apiClient()),
  );
  const [declined, setDeclined] = useState(false);
  if (offer.state === "loading")
    return (
      <p className="auth-note" role="status">
        Checking the invitation…
      </p>
    );
  if (offer.state === "failed") {
    const view = describeProblem(offer.problem, offer.retryAfter);
    // A link that can't be used answers 404; a malformed token answers 422. Neither says why.
    if (view.state === "not_found" || offer.problem.code === "request.validation_failed")
      return <Unusable signedIn={session !== null} />;
    return <LiveProblem problem={offer.problem} retryAfter={offer.retryAfter} onRetry={reload} />;
  }
  if (declined) {
    return (
      <>
        <Heading icon={<Mail size={18} />} title="Invitation declined">
          You won’t join {offer.data.organization_name}. An owner can invite you again.
        </Heading>
        <div className="auth-actions">
          <Link className="af-btn" data-variant="secondary" href={SELECT_ORGANIZATION}>
            Your organizations
          </Link>
        </div>
      </>
    );
  }
  return <Offer offer={offer.data} session={session} onDeclined={() => setDeclined(true)} />;
}

function Offer({
  offer: o,
  session,
  onDeclined,
}: {
  offer: InvitationOffer;
  session: Session | null;
  onDeclined: () => void;
}) {
  const router = useRouter();
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [opening, setOpening] = useState(false);
  const open = async (org: Organization) => {
    setOpening(true);
    // Remembering is a convenience: the organization opens whatever the answer.
    const me = await getMe(apiClient());
    if (me.ok) await rememberOrganization(apiClient(), me.data.revision, org.id);
    router.push(`/${org.slug}`);
  };
  const { busy, problem, answer } = useInvitationDecision(o.id, (joined) =>
    joined ? void open(joined) : onDeclined(),
  );
  const verified = session?.user.email_verified ?? false;
  return (
    <>
      <Heading icon={<Building2 size={18} />} title={`Join ${o.organization_name}`}>
        {o.inviter_name ?? "Someone"} invited <strong className="break-anywhere">{o.email}</strong>{" "}
        to join as <strong>{ORG_ROLE_LABELS[o.role]}</strong>.
      </Heading>
      <p className="auth-note">
        Expires {o.expires_at.slice(0, 10)}. Joining shows you {o.organization_name}’s projects;
        nothing from your other organizations is shared with it.
      </p>
      {session === null ? (
        <>
          <div className="auth-actions">
            <a className="af-btn" data-variant="primary" href={signInHref({})}>
              Sign in to accept
            </a>
          </div>
          <p className="auth-note">After you sign in you come back to this invitation.</p>
          <div className="auth-links">
            <span>
              New to AgentForge? <Link href="/auth/sign-up">Create an account</Link> with{" "}
              <span className="break-anywhere">{o.email}</span>.
            </span>
          </div>
        </>
      ) : o.member_of ? (
        <Alert
          tone="info"
          title="You’re already a member"
          actions={
            <Link
              className="af-btn"
              data-variant="primary"
              data-size="sm"
              href={`/${o.member_of.slug}`}
            >
              Open {o.organization_name}
            </Link>
          }
        >
          No need to accept again.
        </Alert>
      ) : !invitedHere(o, session.user.email) ? (
        <Alert
          tone="warning"
          title="Different account"
          actions={
            <a
              className="af-btn"
              data-variant="secondary"
              data-size="sm"
              href={signInHref({ prompt: "login" })}
            >
              Sign in with another account
            </a>
          }
        >
          This invitation is for <span className="break-anywhere">{o.email}</span>, not the account
          you’re signed in with. Sign in with that address to accept it.
        </Alert>
      ) : (
        <>
          {!verified ? (
            <Alert tone="warning" title="Confirm your email address first">
              Open the link in the message we sent you. The invitation stays valid until it expires.
            </Alert>
          ) : null}
          <div className="auth-actions-row">
            <Button
              variant="primary"
              disabled={!verified || busy || opening}
              onClick={() => void answer("accept")}
            >
              {opening ? "Opening…" : "Accept and join"}
            </Button>
            <Button
              variant="secondary"
              disabled={busy || opening}
              onClick={() => setConfirmDecline(true)}
            >
              Decline
            </Button>
          </div>
          {confirmDecline ? (
            <InlineConfirm
              title={`Decline the invitation to ${o.organization_name}?`}
              confirmLabel="Decline"
              danger
              onCancel={() => setConfirmDecline(false)}
              onConfirm={() => {
                setConfirmDecline(false);
                void answer("decline");
              }}
            >
              The invitation can’t be used afterwards. An owner can invite you again.
            </InlineConfirm>
          ) : null}
          {problem ? <LiveProblem problem={problem} /> : null}
        </>
      )}
    </>
  );
}
