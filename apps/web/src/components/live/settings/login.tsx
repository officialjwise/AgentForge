"use client";

import { Laptop } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button } from "@agentforge/ui/react";
import {
  endMySession,
  endOtherSessions,
  listMySessions,
  type AccountSession,
  type Page,
} from "@/api/account";
import { signOut } from "@/api/auth";
import { apiClient } from "@/api/client";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { PersonalScopeLine, Row, SettingsGroup } from "@/components/settings/layout";
import type { Problem } from "@/lib/problems";
import { sessionLabel } from "@/lib/sessions";
import {
  AccountActionBanner,
  AccountActionLink,
  Loading,
  LiveProblem,
  useLiveSession,
  useNow,
  useRead,
} from "./shared";

/** Settings → Security & login in the live app: the second factor and where the person is signed in. */
export function LiveLoginPanel() {
  const session = useLiveSession();
  const now = useNow();
  return (
    <>
      <PersonalScopeLine />
      <AccountActionBanner />
      <SettingsGroup
        id="mfa"
        title="Multi-factor authentication"
        description="Your identity provider asks for the second factor. No code is ever typed into AgentForge."
      >
        <Row
          label="Second factor"
          hint="Security keys, passkeys and authenticator apps are registered at your identity provider."
          status={
            // `second_factor_at` says whether this sign-in used one, not whether one is set up.
            session.second_factor_at ? (
              <>
                This sign-in used a second factor <Time iso={session.second_factor_at} now={now} />.
              </>
            ) : (
              "This sign-in did not use a second factor."
            )
          }
        >
          <span className="flex flex-wrap gap-2">
            <AccountActionLink action="add_passkey" />
            <AccountActionLink action="add_authenticator" />
            <AccountActionLink action="replace_recovery_codes" />
          </span>
        </Row>
      </SettingsGroup>
      <Sessions />
    </>
  );
}

function Sessions() {
  const [first, reload] = useRead(() => listMySessions(apiClient()));
  // Pages after the first, loaded with "Show more".
  const [more, setMore] = useState<Page<AccountSession>[]>([]);
  const [moreProblem, setMoreProblem] = useState<Problem | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const now = useNow();

  const refresh = () => {
    setMore([]);
    setMoreProblem(null);
    reload();
  };
  const pages = first.state === "done" ? [first.data, ...more] : [];
  const sessions = pages.flatMap((p) => p.data);
  const next = pages.length ? pages[pages.length - 1]!.nextCursor : null;
  const others = sessions.filter((s) => !s.current);

  const endOthers = async () => {
    setBusy(true);
    setProblem(null);
    const result = await endOtherSessions(apiClient());
    setBusy(false);
    if (result.ok) {
      setEnded("Every other session was ended. This one stays signed in.");
      refresh();
    } else setProblem(result.problem);
  };
  const loadMore = async () => {
    if (!next) return;
    setLoadingMore(true);
    setMoreProblem(null);
    const result = await listMySessions(apiClient(), next);
    setLoadingMore(false);
    if (result.ok) setMore((m) => [...m, result.data]);
    else setMoreProblem(result.problem);
  };

  return (
    <SettingsGroup
      id="sessions"
      title="Sessions"
      description="Where you are signed in. A command line you approved in a browser is part of that browser’s session: signing that browser out signs it out too."
      actions={
        others.length ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setEnded(null);
              setConfirmAll(true);
            }}
          >
            Sign out everywhere else
          </Button>
        ) : undefined
      }
    >
      {ended ? (
        <Alert tone="success" title="Signed out">
          {ended}
        </Alert>
      ) : null}
      {confirmAll ? (
        <InlineConfirm
          title="Sign out everywhere else?"
          confirmLabel="Sign out the others"
          danger
          onCancel={() => setConfirmAll(false)}
          onConfirm={() => {
            setConfirmAll(false);
            void endOthers();
          }}
        >
          Every other session is ended. This session stays signed in.
        </InlineConfirm>
      ) : null}
      {problem ? <LiveProblem problem={problem} /> : null}
      {first.state === "loading" ? (
        <Loading what="your sessions" />
      ) : first.state === "failed" ? (
        <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={refresh} />
      ) : (
        <ul className="sd-list">
          {sessions.map((s) => (
            <SessionRow
              key={s.id}
              session={s}
              now={now}
              onEnded={() => {
                setEnded(`${sessionLabel(s)} was signed out.`);
                refresh();
              }}
            />
          ))}
        </ul>
      )}
      {moreProblem ? <LiveProblem problem={moreProblem} onRetry={() => void loadMore()} /> : null}
      {next ? (
        <Button size="sm" variant="ghost" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? "Loading…" : "Show more sessions"}
        </Button>
      ) : null}
      <SignOutFootnote />
    </SettingsGroup>
  );
}

function SessionRow({
  session: s,
  now,
  onEnded,
}: {
  session: AccountSession;
  now: string;
  onEnded: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const end = async () => {
    setBusy(true);
    setProblem(null);
    const result = await endMySession(apiClient(), s.id);
    setBusy(false);
    if (result.ok) onEnded();
    else setProblem(result.problem);
  };
  const label = sessionLabel(s);
  return (
    <li className="sd-list-row">
      <div className="sd-list-main">
        <Laptop size={18} aria-hidden="true" className="subtle flex-none" />
        <div className="min-w-0">
          <span className="sd-row-label">{label}</span>
          <p className="sd-row-hint">
            Signed in <Time iso={s.signed_in_at} now={now} />{" "}
            {s.second_factor ? "with a second factor" : "without a second factor"} · last active{" "}
            <Time iso={s.last_active_at} now={now} />
          </p>
        </div>
      </div>
      <div className="sd-list-actions">
        {s.current ? (
          <Badge tone="accent">This session</Badge>
        ) : (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(true)}>
            Revoke<span className="af-sr-only"> {label}</span>
          </Button>
        )}
      </div>
      {confirm ? (
        <InlineConfirm
          title="Revoke this session?"
          confirmLabel="Revoke"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            void end();
          }}
        >
          That device is signed out and must sign in again.
        </InlineConfirm>
      ) : null}
      {problem ? <LiveProblem problem={problem} /> : null}
    </li>
  );
}

/** Ending this session is signing out, the same as in the account menu. */
function SignOutFootnote() {
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <p className="sd-footnote">
        To end this session, choose{" "}
        <button
          type="button"
          className="sd-text-button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const outcome = await signOut(apiClient());
            if (outcome.ok) window.location.assign(outcome.next);
            else {
              setBusy(false);
              setProblem(outcome.result.ok ? null : outcome.result.problem);
            }
          }}
        >
          Sign out
        </button>{" "}
        here.
      </p>
      {problem ? <LiveProblem problem={problem} /> : null}
    </>
  );
}
