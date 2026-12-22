"use client";

import { Hourglass } from "lucide-react";
import Link from "next/link";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
} from "@agentforge/ui/react";
import { decideApprove, eligibleApprovers } from "@/domain/decide";
import { CLASS_LABEL, matrixRow } from "@/domain/matrix";
import type { Approval } from "@/domain/types";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { ClassChip, PageHeader, StateBadge } from "../../ui/kit";
import { RecentAudit, staffName } from "../common";

function targetHref(a: Approval): string | null {
  switch (a.target.kind) {
    case "config":
      return `/configuration/${encodeURIComponent(a.target.id)}`;
    case "principal":
      return `/staff?focus=${a.target.id}`;
    case "organization":
      return `/organizations?focus=${a.target.id}`;
    case "rollout":
      return "/ai-operations#rollouts";
    case "release":
      return "/releases";
    case "adjustment":
    case "plan":
      return "/finance";
    case "tool":
      return "/security#tools";
    case "pool":
      return "/infrastructure";
    case "break_glass":
      return "/access";
    default:
      return null;
  }
}

function Decision({ s, a }: { s: PreviewState; a: Approval }) {
  const me = actorOf(s);
  const dlg = useActionDialog();
  const decision = decideApprove(me, a);
  const isProposer = a.proposerId === me.id;
  const open = a.state === "proposed" || a.state === "cooling_off";

  if (!open) {
    return (
      <>
        <Panel aria-labelledby="decision">
          <PanelHeader id="decision" title="Decision" />
          <PanelBody>
            {a.state === "refused_no_independent_approver" ? (
              <Alert tone="danger" title="Refused: no independent approver">
                {a.decisionReason ??
                  "Class C needs a genuinely independent second person and never falls back to self-approval."}
              </Alert>
            ) : (
              <dl className="kv">
                <dt>Outcome</dt>
                <dd>
                  <StateBadge state={a.state} />
                </dd>
                <dt>Decided by</dt>
                <dd>
                  {a.approverId
                    ? staffName(s, a.approverId)
                    : a.state === "cancelled"
                      ? `${staffName(s, a.proposerId)} (proposer)`
                      : "—"}
                </dd>
                <dt>Decided at</dt>
                <dd>{a.decidedAt ? formatUtc(a.decidedAt) : "—"}</dd>
                <dt>Reason</dt>
                <dd>{a.decisionReason ?? "—"}</dd>
              </dl>
            )}
          </PanelBody>
        </Panel>
        {dlg.element}
      </>
    );
  }

  // Both branches render [Panel, dialog] in the same positions, so deciding does not remount the
  // dialog and reset its step.
  return (
    <>
      <Panel aria-labelledby="decision">
        <PanelHeader
          id="decision"
          title="Your decision"
          description={
            isProposer
              ? "You proposed this. You can cancel it; you can never approve it."
              : undefined
          }
        />
        <PanelBody>
          {a.state === "cooling_off" ? (
            <div style={{ marginBottom: "1rem" }}>
              <Alert tone="warning" title="Single-operator mode: cooling-off">
                <p>
                  No second eligible approver existed when this was proposed, so it entered governed
                  single-operator mode: reason, cooling-off, out-of-band notification, cancellation
                  and a retrospective review. It is recorded as single-operator, never as dual
                  control.
                </p>
                <p
                  style={{
                    marginTop: "0.5rem",
                    display: "flex",
                    gap: "0.375rem",
                    alignItems: "center",
                  }}
                >
                  <Hourglass size={14} aria-hidden="true" /> Cooling-off period:{" "}
                  <strong>not configured</strong> (owner decision OD-17). The preview therefore
                  never completes it.
                </p>
              </Alert>
            </div>
          ) : null}
          <div className="actions" style={{ alignItems: "flex-start" }}>
            {a.state === "proposed" ? (
              <>
                <GuardedButton
                  variant="primary"
                  size="md"
                  decision={decision}
                  attempt={() => actions.approve(a.id, "attempt")}
                  onAllowed={() =>
                    dlg.open({
                      title: `Approve: ${a.title}`,
                      cls: a.cls,
                      row: a.row,
                      summary: (
                        <p>
                          {a.summary} Approving executes the change at once (simulated) and records
                          both decisions.
                        </p>
                      ),
                      change: a.change,
                      confirmLabel: "Confirm and approve",
                      run: (reason) => actions.approve(a.id, reason),
                    })
                  }
                >
                  Approve
                </GuardedButton>
                <GuardedButton
                  size="md"
                  decision={decision}
                  showReason={false}
                  attempt={() => actions.reject(a.id, "attempt")}
                  onAllowed={() =>
                    dlg.open({
                      title: `Reject: ${a.title}`,
                      cls: a.cls,
                      row: a.row,
                      summary: <p>Rejecting applies nothing. The proposer sees your reason.</p>,
                      confirmLabel: "Confirm rejection",
                      destructive: true,
                      run: (reason) => actions.reject(a.id, reason),
                    })
                  }
                >
                  Reject
                </GuardedButton>
              </>
            ) : null}
            {isProposer ? (
              <Button
                onClick={() =>
                  dlg.open({
                    title: `Cancel: ${a.title}`,
                    cls: a.cls,
                    row: a.row,
                    summary: <p>Cancelling withdraws your proposal. Nothing is applied.</p>,
                    reasonRequired: false,
                    confirmLabel: "Confirm cancellation",
                    destructive: true,
                    run: () => actions.cancel(a.id),
                  })
                }
              >
                Cancel proposal
              </Button>
            ) : null}
          </div>
        </PanelBody>
      </Panel>
      {dlg.element}
    </>
  );
}

export function ApprovalDetail({ id }: { id: string }) {
  const s = usePreviewState();
  if (!s) return null;
  const a = s.approvals.find((x) => x.id === id);
  if (!a) {
    return (
      <EmptyState
        title="Approval not found"
        headingLevel={1}
        actions={<Link href="/approvals">All approvals</Link>}
      >
        There is no approval {id} in the preview data. It may have been reset.
      </EmptyState>
    );
  }
  const others = eligibleApprovers(a.row, a.proposerId, s.staff);
  const href = targetHref(a);
  const m = matrixRow(a.row);
  return (
    <div className="stack">
      <PageHeader
        panelId="approvals"
        eyebrow={<span className="mono">{a.id}</span>}
        title={a.title}
        lede={a.summary}
        actions={
          <span className="actions">
            <ClassChip cls={a.cls} />
            <StateBadge state={a.state} />
            {a.mode === "single_operator" ? <Badge tone="warning">single operator</Badge> : null}
          </span>
        }
      />
      <div className="split">
        <div className="stack">
          <Decision s={s} a={a} />
          {a.change?.length ? (
            <Panel aria-labelledby="change">
              <PanelHeader
                id="change"
                title="Change"
                description="Old and new values. Digests and metadata only; never content."
              />
              <PanelBody className="stack" style={{ gap: "0.5rem" }}>
                {a.change.map((c) => (
                  <div key={c.field} className="diff">
                    <div className="diff-before">
                      <p className="diff-label">Before · {c.field}</p>
                      <p className="mono break-anywhere">{c.before}</p>
                    </div>
                    <div className="diff-after">
                      <p className="diff-label">After · {c.field}</p>
                      <p className="mono break-anywhere">{c.after}</p>
                    </div>
                  </div>
                ))}
              </PanelBody>
            </Panel>
          ) : null}
          <RecentAudit
            s={s}
            title="Audit records for this request"
            filter={(e) => e.approvalId === a.id}
            limit={10}
          />
        </div>
        <Panel aria-labelledby="facts">
          <PanelHeader id="facts" title="Request" />
          <PanelBody>
            <dl className="kv">
              <dt>Matrix row</dt>
              <dd>
                <span className="mono">row {a.row}</span> · {m.action}
              </dd>
              <dt>Class</dt>
              <dd>{CLASS_LABEL[a.cls]}</dd>
              <dt>Proposer</dt>
              <dd>{staffName(s, a.proposerId)}</dd>
              <dt>Created</dt>
              <dd>{formatUtc(a.createdAt)}</dd>
              <dt>Reason</dt>
              <dd>{a.reason}</dd>
              <dt>Target</dt>
              <dd>{href ? <Link href={href}>{a.target.label}</Link> : a.target.label}</dd>
              <dt>Eligible approvers</dt>
              <dd>
                {others.length
                  ? others.map((p) => p.name).join(", ")
                  : a.cls === "C"
                    ? "None other than the proposer: class C is refused"
                    : "None other than the proposer: single-operator mode"}
                {s.pool === "single_operator" ? (
                  <span className="block subtle">Preview scenario: sole operator</span>
                ) : null}
              </dd>
              <dt>Mode</dt>
              <dd>
                {a.mode === "dual"
                  ? "Dual control"
                  : "Single operator (not equivalent to dual control)"}
              </dd>
            </dl>
          </PanelBody>
        </Panel>
      </div>
    </div>
  );
}
