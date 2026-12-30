"use client";

import { SearchX } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  buttonProps,
} from "@agentforge/ui/react";
import { APPROVAL_ID, getApproval, type Approval, type Verdict } from "@/api/approvals";
import { CONSOLE_ROLE, type StaffRole } from "@/api/roles";
import type { StaffSession } from "@/api/session";
import { CLASS_LABEL } from "@/domain/matrix";
import { ROLES } from "@/domain/roles";
import { closedBecause, isOpen, outcome, stateWords } from "@/lib/approval-words";
import { formatUtc } from "@/lib/format";
import { ApprovalBadges, personName } from "./Approvals";
import { DecisionDialog, VERDICT } from "./DecisionDialog";
import { Loading, PageTitle, ReadProblem, useRead } from "./reading";

const roleName = (role: StaffRole) =>
  Object.hasOwn(CONSOLE_ROLE, role) ? ROLES[CONSOLE_ROLE[role]].label : role;

function NoSuchRequest() {
  return (
    <EmptyState
      icon={<SearchX size={20} />}
      title="No request to show"
      headingLevel={1}
      actions={
        <Link href="/approvals" prefetch={false} {...buttonProps()}>
          All requests
        </Link>
      }
    >
      There is no request with this address, or your roles do not let you see it.
    </EmptyState>
  );
}

/** What the API answered to the decision. It takes the focus, because the button is gone. */
function Answered({ approval }: { approval: Approval }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const { tone, title, body } = outcome(approval);
  return (
    <div ref={box} tabIndex={-1}>
      <Alert tone={tone} title={title}>
        {body}
      </Alert>
    </div>
  );
}

/** The decisions of the API's answer that this console knows. A newer API may offer more. */
const offered = (a: Approval) => a.can.filter((verdict) => Object.hasOwn(VERDICT, verdict));

function why(a: Approval, me: string): string {
  // The API offers nothing to anybody then, but closes the request only a little later.
  if (a.can.length === 0 && Date.parse(a.expires_at) <= Date.now())
    return "The time to decide it is over.";
  if (a.state === "cooling_off" && a.requested_by.staff_id === me)
    return a.can.includes("cancel")
      ? "You asked for this alone. You can withdraw it until it happens."
      : "You asked for this alone.";
  if (a.requested_by.staff_id === me)
    return "You asked for this, so somebody else has to decide it.";
  if (a.subject?.staff_id === me) return "This is about you, so somebody else has to decide it.";
  if (a.can.length === 0) return "Your roles do not let you decide this request.";
  return offered(a).length > 0
    ? "Look at the change and the reason first."
    : "This console does not know the decision that the administration API offers here.";
}

function Decision({
  approval: a,
  session,
  running,
  onDecide,
  onAgain,
}: {
  approval: Approval;
  session: StaffSession;
  /** A decision is on its way, so no second one can start. */
  running: boolean;
  onDecide: (verdict: Verdict) => void;
  onAgain: () => void;
}) {
  if (isOpen(a))
    return (
      <Panel aria-labelledby="decision">
        <PanelHeader id="decision" title="Decision" description={why(a, session.staff.id)} />
        <PanelBody className="stack">
          {a.state === "cooling_off" ? (
            <Alert tone="warning" title="One person asked for this alone">
              {a.held_until
                ? `Nobody else could approve it. It happens at ${formatUtc(a.held_until)} unless somebody stops it.`
                : "Nobody else could approve it, so it is held back."}
            </Alert>
          ) : null}
          {offered(a).length > 0 ? (
            <div className="actions">
              {offered(a).map((verdict) => (
                <Button
                  key={verdict}
                  variant={verdict === "approve" ? "primary" : "secondary"}
                  pending={running}
                  onClick={() => onDecide(verdict)}
                >
                  {VERDICT[verdict].button}
                </Button>
              ))}
            </div>
          ) : null}
          {running ? <p role="status">Your decision is on its way…</p> : null}
          <p className="muted">Can be decided until {formatUtc(a.expires_at)}.</p>
        </PanelBody>
      </Panel>
    );
  const alone = a.mode === "single_operator" && a.decided_by?.staff_id === a.requested_by.staff_id;
  return (
    <Panel aria-labelledby="decision">
      <PanelHeader id="decision" title="Decision" />
      <PanelBody className="stack">
        <dl className="kv">
          <dt>Outcome</dt>
          <dd>{stateWords(a.state).label}</dd>
          <dt>Decided by</dt>
          <dd>
            {!a.decided_by
              ? "Nobody"
              : alone
                ? `${personName(a.decided_by)}, alone`
                : `${personName(a.decided_by)}${a.decided_role ? ` (${roleName(a.decided_role)})` : ""}`}
          </dd>
          {a.decided_at ? (
            <>
              <dt>Decided at</dt>
              <dd>{formatUtc(a.decided_at)}</dd>
            </>
          ) : null}
          {a.decision_reason ? (
            <>
              <dt>{a.state === "rejected" ? "Reason" : "Comment"}</dt>
              <dd>{a.decision_reason}</dd>
            </>
          ) : null}
          {a.close_reason ? (
            <>
              <dt>Why it was closed</dt>
              <dd>{closedBecause(a.close_reason)}</dd>
            </>
          ) : null}
          {a.executed_at ? (
            <>
              <dt>Done at</dt>
              <dd>{formatUtc(a.executed_at)}</dd>
            </>
          ) : null}
        </dl>
        {a.state === "approved" ? (
          <div>
            <Button onClick={onAgain}>Read it again</Button>
          </div>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

function Changes({ changes }: { changes: Approval["changes"] }) {
  return (
    <Panel aria-labelledby="changes">
      <PanelHeader id="changes" title="What would change" />
      <PanelBody className="stack">
        {changes.map((c, i) => (
          <div key={`${c.field}-${i}`} className="diff">
            <div className="diff-before">
              <p className="diff-label">{c.field.replace(/_/g, " ")}, now</p>
              <p className="break-anywhere">{c.from ?? "Nothing"}</p>
            </div>
            <div className="diff-after">
              <p className="diff-label">{c.field.replace(/_/g, " ")}, then</p>
              <p className="break-anywhere">{c.to ?? "Nothing"}</p>
            </div>
          </div>
        ))}
      </PanelBody>
    </Panel>
  );
}

function Facts({ approval: a }: { approval: Approval }) {
  return (
    <Panel aria-labelledby="facts">
      <PanelHeader id="facts" title="Request" />
      <PanelBody>
        <dl className="kv">
          <dt>Asked by</dt>
          <dd>
            {personName(a.requested_by)} ({roleName(a.requested_role)})
          </dd>
          <dt>Asked at</dt>
          <dd>{formatUtc(a.requested_at)}</dd>
          <dt>Reason</dt>
          <dd>{a.reason}</dd>
          <dt>About</dt>
          <dd>
            {a.target.label ? <span className="block">{a.target.label}</span> : null}
            <span className="block subtle">
              {a.target.type.replace(/_/g, " ")} <span className="mono">{a.target.id}</span>
            </span>
          </dd>
          {a.subject ? (
            <>
              <dt>Member of staff</dt>
              <dd>{personName(a.subject)}</dd>
            </>
          ) : null}
          {a.tenant_id ? (
            <>
              <dt>Organization</dt>
              <dd className="mono">{a.tenant_id}</dd>
            </>
          ) : null}
          <dt>Class</dt>
          <dd>{CLASS_LABEL[a.class]}</dd>
          <dt>Number</dt>
          <dd className="mono">{a.id}</dd>
        </dl>
      </PanelBody>
    </Panel>
  );
}

interface Opening {
  count: number;
  verdict: Verdict;
  confirmFirst: boolean;
  open: boolean;
}

function Request({ id, session }: { id: string; session: StaffSession }) {
  const [loaded, readAgain] = useRead(() => getApproval(id));
  const [answer, setAnswer] = useState<Approval | null>(null);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [running, setRunning] = useState(false);

  function again() {
    setAnswer(null);
    setOpening(null);
    readAgain();
  }
  if (loaded.state === "loading")
    return (
      <div className="stack">
        <PageTitle title="Request" />
        <Loading what="the request" />
      </div>
    );
  if (loaded.state === "failed")
    return loaded.problem.status === 404 ? (
      <NoSuchRequest />
    ) : (
      <div className="stack">
        <PageTitle title="Request" />
        <ReadProblem problem={loaded.problem} what="this request" onAgain={again} />
      </div>
    );
  const a = answer ?? loaded.data;
  const { fresh_until: fresh, window_seconds } = session.step_up;
  const show = (open: boolean) => setOpening((now) => now && { ...now, open });
  const decide = (verdict: Verdict) =>
    setOpening({
      count: (opening?.count ?? 0) + 1,
      verdict,
      confirmFirst: !fresh || Date.parse(fresh) <= Date.now(),
      open: true,
    });
  return (
    <div className="stack">
      <PageTitle
        title={a.title}
        above={
          <Link href="/approvals" prefetch={false}>
            Approvals
          </Link>
        }
      >
        <ApprovalBadges a={a} />
      </PageTitle>
      {/* Before the answer: a dialog has to be closed before anything outside it can take the focus. */}
      {opening ? (
        <DecisionDialog
          key={opening.count}
          approval={a}
          verdict={opening.verdict}
          confirmFirst={opening.confirmFirst}
          minutes={Math.floor(window_seconds / 60)}
          open={opening.open}
          busy={running}
          onClose={(stale) => (stale ? again() : show(false))}
          onSend={() => setRunning(true)}
          onDone={(next) => {
            setRunning(false);
            setAnswer(next);
            show(false);
          }}
          onProblem={() => {
            setRunning(false);
            show(true);
          }}
        />
      ) : null}
      {answer ? <Answered approval={answer} /> : null}
      <div className="split">
        <div className="stack">
          <Decision
            approval={a}
            session={session}
            running={running}
            onDecide={decide}
            onAgain={again}
          />
          {a.changes.length > 0 ? <Changes changes={a.changes} /> : null}
        </div>
        <Facts approval={a} />
      </div>
    </div>
  );
}

/** One request, from the address in an email or from the list. */
export function ApprovalDetail({ id, session }: { id: string; session: StaffSession }) {
  return APPROVAL_ID.test(id) ? <Request key={id} id={id} session={session} /> : <NoSuchRequest />;
}
