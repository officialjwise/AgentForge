"use client";

import {
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Clock,
  ExternalLink,
  Pause,
  Play,
  ShieldX,
  UserRoundX,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Alert, Button, EmptyState } from "@agentforge/ui/react";
import { Mark } from "@/components/shell/Logo";
import { useOrgContext } from "@/preview/context";
import { usePlugins, type ConnectResult } from "@/preview/plugins";
import type { PluginListing } from "@/preview/plugin-types";
import { PluginMark } from "./PluginMark";
import { useMedia, useOffline } from "./shared";

/**
 * Connecting a plugin. AgentForge explains what will be shared and then hands over to the
 * provider: the real sign-in happens on the provider's own page, at its own address, and AgentForge
 * never draws a provider's password form. The preview cannot leave for a provider, so after
 * "Continue" it stops and lets you choose the provider's answer, labelled as a simulation.
 */

const RESULTS: readonly ConnectResult[] = ["approved", "denied", "expired", "wrong_account"];

/** Only relative paths inside this workspace may be returned to. */
export function safeReturn(orgSlug: string, value: string | null): string | null {
  if (!value) return null;
  const path = value.replace(/^\/+/, "");
  if (!/^[a-z0-9][a-z0-9/-]{0,120}$/.test(path) || path.includes("..") || path.includes("//"))
    return null;
  return `/${orgSlug}/${path}`;
}

export function PluginConnect({ params }: { params: Record<string, string> }) {
  const view = usePlugins();
  const ctx = useOrgContext();
  const listing = view.listing(params.plugin ?? "");
  if (!listing || listing.kind !== "connector")
    return (
      <EmptyState title="Nothing to connect here" headingLevel={1}>
        <Link href={ctx.href("plugins/directory")}>Open the directory</Link>
      </EmptyState>
    );
  return <Connect key={`${view.orgId}:${listing.id}`} listing={listing} />;
}

function Connect({ listing }: { listing: PluginListing }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const router = useRouter();
  const search = useSearchParams();
  const offline = useOffline();
  const personalWorkspace = ctx.org?.governance === "personal";
  const manage = ctx.can("integrations.manage");
  const another = search.get("another") === "1";
  const reconnectAccount = search.get("account");
  const returnTo = safeReturn(ctx.slug, search.get("return"));
  const resultParam = search.get("result") as ConnectResult | null;
  const result = resultParam && RESULTS.includes(resultParam) ? resultParam : null;
  const me = ctx.data.users.find((u) => u.id === ctx.data.currentUserId);
  const existing = view.connectionsFor(listing.id);
  const [owner, setOwner] = useState<"personal" | "organization">(
    reconnectAccount
      ? (existing.find((c) => c.account === reconnectAccount)?.owner ?? "personal")
      : "personal",
  );
  const ownerId = useId();
  const pending = view.slice.pending?.pluginId === listing.id ? view.slice.pending : null;

  // The account the person means to use; a new account is chosen at the provider. GitHub accounts
  // are logins, not addresses: the sample personal login comes from the person's name.
  const login = (me?.name ?? "you").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const local = (me?.email ?? "you@example.test").split("@")[0];
  const github = listing.id === "github";
  const intended =
    reconnectAccount ??
    (another
      ? null
      : github
        ? owner === "organization"
          ? `${ctx.org?.slug ?? "workspace"} (GitHub organization)`
          : login
        : (me?.email ?? null));
  const simulatedAccount = intended ?? (github ? `${login}-2` : `${local}.second@example.test`);
  const otherAccount = github ? `other-${login}` : `other.${local}@example.test`;

  const go = (r: ConnectResult | null, as?: string) => {
    const p = new URLSearchParams(search);
    if (r) p.set("result", r);
    else p.delete("result");
    if (as) p.set("as", as);
    else p.delete("as");
    router.replace(`${ctx.href(`plugins/${listing.id}/connect`)}?${p.toString()}`, {
      scroll: false,
    });
  };

  function begin() {
    view.store.startConnect(view.orgId, {
      pluginId: listing.id,
      account: simulatedAccount,
      owner,
      returnTo: returnTo ?? ctx.href(`plugins/${listing.id}`),
    });
  }

  function answer(r: ConnectResult) {
    view.store.completeConnect(
      view.orgId,
      r,
      { id: ctx.data.currentUserId, name: me?.name ?? "You" },
      ctx.data.now,
    );
    go(r, r === "approved" ? simulatedAccount : undefined);
  }

  const blocked =
    listing.availability !== "available"
      ? `${listing.name} is planned and cannot be connected yet.`
      : !view.mayConnect(listing.id)
        ? `${ctx.org?.name} has not approved ${listing.name}. Request access from its page.`
        : null;

  let left: React.ReactNode;
  if (result) {
    left = (
      <Outcome
        listing={listing}
        result={result}
        account={search.get("as")?.slice(0, 120) ?? simulatedAccount}
        intended={intended}
        otherAccount={otherAccount}
        returnTo={returnTo}
        onRetry={() => {
          view.store.cancelConnect(view.orgId);
          go(null);
        }}
        onUseOther={() => {
          view.store.startConnect(view.orgId, {
            pluginId: listing.id,
            account: otherAccount,
            owner,
            returnTo: returnTo ?? ctx.href(`plugins/${listing.id}`),
          });
          view.store.completeConnect(
            view.orgId,
            "approved",
            { id: ctx.data.currentUserId, name: me?.name ?? "You" },
            ctx.data.now,
          );
          go("approved", otherAccount);
        }}
      />
    );
  } else if (pending) {
    left = (
      <div className="handoff-stack">
        <Marks listing={listing} />
        <h1 className="handoff-title">Waiting for {listing.name}</h1>
        <p className="handoff-lede">
          In the product, {listing.name}&apos;s own sign-in page opens in a new tab, at its own
          address and in its own design. You sign in there and choose what to allow; AgentForge
          never sees your password. This tab waits, then carries on when {listing.name} answers.
        </p>
        <div className="sim-box" role="group" aria-labelledby="sim-title">
          <p id="sim-title" className="sim-box-title">
            Preview: choose how {listing.name} answers (simulated)
          </p>
          <div className="sim-box-actions">
            <Button variant="primary" size="sm" onClick={() => answer("approved")}>
              Allow as {simulatedAccount}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => answer("denied")}>
              Deny
            </Button>
            <Button variant="secondary" size="sm" onClick={() => answer("expired")}>
              Let it expire
            </Button>
            <Button variant="secondary" size="sm" onClick={() => answer("wrong_account")}>
              Sign in as another account
            </Button>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={() => view.store.cancelConnect(view.orgId)}>
          Cancel and stay in AgentForge
        </Button>
      </div>
    );
  } else {
    left = (
      <div className="handoff-stack">
        <Marks listing={listing} />
        <h1 className="handoff-title">From AgentForge to {listing.name} and back</h1>
        <p className="handoff-lede">
          {listing.summary}. {listing.name}&apos;s own sign-in page opens in a new tab.
        </p>
        {blocked ? (
          <Alert tone="warning" title="Can't connect">
            {blocked}
          </Alert>
        ) : null}
        {offline ? (
          <Alert tone="warning" title="You're offline">
            Connecting needs a connection.
          </Alert>
        ) : null}
        <dl className="handoff-facts">
          <div>
            <dt>Workspace</dt>
            <dd>
              {ctx.org?.name}
              <span className="subtle"> · {personalWorkspace ? "Personal" : "Organization"}</span>
            </dd>
          </div>
          <div>
            <dt>Account</dt>
            <dd>{intended ?? `A new account: you choose it at ${listing.name}`}</dd>
          </div>
          <div>
            <dt>It will be able to</dt>
            <dd>
              <ul className="handoff-scopes">
                {listing.scopes.map((s) => (
                  <li key={s.id} data-access={s.access}>
                    {s.label}
                    {s.access === "write" ? (
                      <span className="subtle"> · you review each change first</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
        {!personalWorkspace && manage && !reconnectAccount ? (
          <fieldset className="handoff-owner">
            <legend className="af-label">Who uses this connection</legend>
            <label>
              <input
                type="radio"
                name={ownerId}
                checked={owner === "personal"}
                onChange={() => setOwner("personal")}
              />
              <span>
                Only me
                <span className="block subtle text-xs">
                  A personal connection. It never gives a team access.
                </span>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name={ownerId}
                checked={owner === "organization"}
                onChange={() => setOwner("organization")}
              />
              <span>
                {ctx.org?.name}
                <span className="block subtle text-xs">
                  An organization installation, used where your policy allows.
                </span>
              </span>
            </label>
          </fieldset>
        ) : !personalWorkspace ? (
          <p className="subtle text-sm">
            This is a personal connection: only you can use it. Only owners and admins can install a
            plugin for the whole organization.
          </p>
        ) : null}
        <div className="handoff-actions">
          <Button variant="primary" disabled={Boolean(blocked) || offline} onClick={begin}>
            Continue to {listing.name}
            <ExternalLink size={15} aria-hidden="true" />
            <span className="af-sr-only"> (opens in a new tab)</span>
          </Button>
          <Link
            href={returnTo ?? ctx.href(`plugins/${listing.id}`)}
            className="af-btn"
            data-variant="ghost"
          >
            Cancel
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="connect-handoff">
      <div className="handoff-panel">
        <Link href={returnTo ?? ctx.href(`plugins/${listing.id}`)} className="plugin-back">
          <ArrowLeft size={16} aria-hidden="true" /> {returnTo ? "Back" : listing.name}
        </Link>
        {left}
      </div>
      <WorkflowPreview listing={listing} />
    </div>
  );
}

function Marks({ listing }: { listing: PluginListing }) {
  return (
    <div className="handoff-marks" aria-hidden="true">
      <span className="handoff-mark">
        <Mark size={34} />
      </span>
      <span className="handoff-arrow" />
      <span className="handoff-mark">
        <PluginMark listing={listing} size={40} />
      </span>
    </div>
  );
}

function Outcome({
  listing,
  result,
  account,
  intended,
  otherAccount,
  returnTo,
  onRetry,
  onUseOther,
}: {
  listing: PluginListing;
  result: ConnectResult;
  account: string;
  intended: string | null;
  otherAccount: string;
  returnTo: string | null;
  onRetry: () => void;
  onUseOther: () => void;
}) {
  const ctx = useOrgContext();
  const back = returnTo ?? ctx.href(`plugins/${listing.id}`);
  const content = {
    approved: {
      icon: <CheckCircle2 size={28} />,
      title: `${listing.name} is connected`,
      body: `Connected as ${account} in ${ctx.org?.name} (simulated: no provider was contacted).`,
    },
    denied: {
      icon: <ShieldX size={28} />,
      title: "You didn't allow access",
      body: `${listing.name} said no, so nothing was connected and nothing was shared.`,
    },
    expired: {
      icon: <Clock size={28} />,
      title: "The sign-in took too long",
      body: `The consent at ${listing.name} expired before it came back. Nothing was connected. Start again when you're ready.`,
    },
    wrong_account: {
      icon: <UserRoundX size={28} />,
      title: "That's a different account",
      body: `You chose ${intended ?? "a new account"}, but signed in at ${listing.name} as ${otherAccount}. Nothing was connected.`,
    },
  }[result];
  return (
    <div className="handoff-stack" role="status">
      <span className="handoff-outcome-icon" data-result={result} aria-hidden="true">
        {content.icon}
      </span>
      <h1 className="handoff-title">{content.title}</h1>
      <p className="handoff-lede">{content.body}</p>
      <div className="handoff-actions">
        {result === "approved" ? (
          <Link href={back} className="af-btn" data-variant="primary">
            {returnTo ? "Back to where you were" : `Open ${listing.name}`}
          </Link>
        ) : result === "wrong_account" ? (
          <>
            <Button variant="primary" onClick={onUseOther}>
              Use {otherAccount} instead
            </Button>
            <Button variant="secondary" onClick={onRetry}>
              Try again
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" onClick={onRetry}>
              {result === "expired" ? "Start again" : "Try again"}
            </Button>
            <Link href={back} className="af-btn" data-variant="ghost">
              {returnTo ? "Back to where you were" : "Back"}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

/** An illustrative composer that types a request on a grid. Pausable; still for reduced motion. */
function WorkflowPreview({ listing }: { listing: PluginListing }) {
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const [paused, setPaused] = useState(false);
  const text = listing.tryIt[0] ?? listing.summary;
  const [shown, setShown] = useState(0);
  const animate = !reduced && !paused;
  useEffect(() => {
    if (!animate) return;
    const t = setInterval(() => setShown((n) => (n >= text.length + 18 ? 0 : n + 1)), 70);
    return () => clearInterval(t);
  }, [animate, text.length]);
  const visible = reduced ? text : text.slice(0, Math.min(shown, text.length));
  return (
    <div className="handoff-preview">
      <span className="handoff-preview-tag">Illustrative demo</span>
      <p className="af-sr-only">
        Illustrative demo: a task that uses {listing.name}, “{text}”.
      </p>
      <div className="handoff-composer" aria-hidden="true">
        <p>
          <span className="handoff-composer-tool">{listing.name}</span> {visible}
          {animate ? <span className="handoff-caret" /> : null}
        </p>
        <div className="handoff-composer-bar">
          <span className="handoff-composer-chip">Plan first</span>
          <span className="handoff-composer-send">
            <ArrowUp size={14} />
          </span>
        </div>
      </div>
      {!reduced ? (
        <button
          type="button"
          className="handoff-pause"
          aria-label={paused ? "Play the demo" : "Pause the demo"}
          aria-pressed={paused}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
        </button>
      ) : null}
    </div>
  );
}
