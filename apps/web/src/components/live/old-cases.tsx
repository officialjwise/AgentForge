"use client";

import { Lock } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  Panel,
  PanelBody,
  PanelHeader,
  SelectField,
  TextAreaField,
} from "@agentforge/ui/react";
import {
  askForHandover,
  decideHandover,
  listHistoricalCases,
  type HandoverKind,
  type HistoricalCase,
} from "@/api/cases";
import { apiClient, newIdempotencyKey, type ApiResult } from "@/api/client";
import { listMembers, memberName } from "@/api/members";
import { Time } from "@/components/Time";
import {
  CASE_PURPOSES,
  CASE_REASON_MAX,
  caseReason,
  caseReasonError,
  HANDOVER_STATUS,
  scopePeriod,
} from "@/lib/live-cases";
import { allows } from "@/lib/live-sections";
import type { Problem } from "@/lib/problems";
import { usePages } from "./pages";
import { useLiveOrganization } from "./settings/organization";
import { Loading, LiveProblem, useLiveSession, useNow, useRead } from "./settings/shared";

/**
 * Cases from the time when this organization was somebody's personal workspace (3D-4). They are
 * closed to everybody until a handover is approved. Who may ask and who may decide comes from the
 * membership's `permissions`; the server decides again, and refuses an owner's request while the
 * person whose workspace it was is still here. A title is shown only when the API gives it.
 */

const personName = (p: { name: string | null }) => p.name ?? "someone with no name on record";

type Asking = "ask" | "approve" | "reject";

export function OldCases() {
  const m = useLiveOrganization();
  const me = useLiveSession().user.id;
  const { first, rows, more, reload } = usePages(
    (cursor) => listHistoricalCases(apiClient(), m.id, cursor),
    (c) => c.id,
  );
  const [open, setOpen] = useState<{ row: HistoricalCase; what: Asking } | null>(null);
  const now = useNow();
  const mine = allows(m, "case.handover.request");
  const kind: HandoverKind | null = mine
    ? "handover"
    : allows(m, "case.handover.recover")
      ? "recovery"
      : null;
  const mayDecide = allows(m, "case.handover.decide");
  const close = () => setOpen(null);
  const done = () => {
    close();
    reload();
  };
  return (
    <Panel aria-labelledby="old-cases-title">
      <PanelHeader id="old-cases-title" title="Cases from the personal workspace" />
      <PanelBody>
        <p className="text-sm muted" style={{ margin: 0 }}>
          {m.name} was {mine ? "your" : "somebody’s"} personal workspace before. Cases that reach
          back into that time are closed to everybody{mine ? ", you included," : ""} until a
          security administrator who neither asked nor would lead the case approves a handover.
          {kind === "recovery"
            ? " An owner can ask only once the person whose workspace it was has left."
            : ""}
        </p>
      </PanelBody>
      {first.state === "loading" ? (
        <PanelBody>
          <Loading what="old cases" />
        </PanelBody>
      ) : first.state === "failed" ? (
        <PanelBody>
          <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />
        </PanelBody>
      ) : rows.length === 0 ? (
        <PanelBody>
          <p className="text-sm subtle" style={{ margin: 0 }}>
            No closed case reaches back into that time.
          </p>
        </PanelBody>
      ) : (
        <ul className="row-list" aria-labelledby="old-cases-title">
          {rows.map((c) => (
            <OldCaseRow
              key={c.id}
              row={c}
              now={now}
              kind={kind}
              decides={
                mayDecide &&
                c.handover?.status === "pending" &&
                c.handover.requested_by.user_id !== me &&
                c.handover.lead.user_id !== me
              }
              onOpen={(what) => setOpen({ row: c, what })}
            />
          ))}
        </ul>
      )}
      {more ? <PanelBody>{more}</PanelBody> : null}
      {open?.what === "ask" && kind ? (
        <AskDialog row={open.row} kind={kind} onClose={close} onDone={done} />
      ) : null}
      {open && open.what !== "ask" ? (
        <DecideDialog
          row={open.row}
          approve={open.what === "approve"}
          onClose={close}
          onDone={done}
        />
      ) : null}
    </Panel>
  );
}

function OldCaseRow({
  row: c,
  now,
  kind,
  decides,
  onOpen,
}: {
  row: HistoricalCase;
  now: string;
  kind: HandoverKind | null;
  decides: boolean;
  onOpen: (what: Asking) => void;
}) {
  const h = c.handover;
  const pending = h?.status === "pending";
  const status = h ? HANDOVER_STATUS[h.status] : null;
  // Read out with each button, since the title may not be shown.
  const which = <span className="af-sr-only"> {c.title ?? c.id}</span>;
  return (
    <li className="list-row">
      <div className="min-w-0">
        <span className="historical-title">
          <Lock size={14} aria-hidden="true" className="subtle" />{" "}
          {c.title ?? "Title not shown to you"}
        </span>
        <span className="meta-line">
          <span className="af-mono break-anywhere">{c.id}</span>
          <span aria-hidden="true">·</span>
          <span>
            opened <Time iso={c.created_at} now={now} />
          </span>
        </span>
        {c.scope ? (
          <span className="meta-line">
            <span>{CASE_PURPOSES[c.scope.purpose]}</span>
            <span aria-hidden="true">·</span>
            <span>evidence received: {scopePeriod(c.scope)}</span>
          </span>
        ) : null}
        {h ? (
          <>
            <span className="meta-line">
              <span>
                {h.recovery ? "asked as an owner" : "asked"} by {personName(h.requested_by)}, lead{" "}
                {personName(h.lead)}
              </span>
              {pending ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    can be decided until <Time iso={h.expires_at} now={now} />
                  </span>
                </>
              ) : null}
            </span>
            <span className="meta-line break-anywhere">Reason: {h.reason}</span>
            {h.status === "rejected" && h.decision_reason ? (
              <span className="meta-line break-anywhere">
                Rejected by {h.decided_by ? personName(h.decided_by) : "a security administrator"}:{" "}
                {h.decision_reason}
              </span>
            ) : null}
            {h.approver_available === false ? (
              <span className="meta-line">
                Nobody can approve this at the moment: it takes a security administrator who neither
                asked nor would lead the case.
              </span>
            ) : null}
          </>
        ) : (
          <span className="meta-line">No handover asked for</span>
        )}
      </div>
      <div className="list-aside historical-aside">
        <span className="flex flex-wrap gap-1 justify-end">
          {status ? (
            <Badge tone={status.tone}>{status.label}</Badge>
          ) : (
            <Badge tone="neutral">Closed</Badge>
          )}
        </span>
        <span className="flex flex-wrap gap-2 justify-end">
          {kind ? (
            <Button size="sm" variant="secondary" onClick={() => onOpen("ask")}>
              {pending ? "Ask again…" : "Ask to open…"}
              {which}
            </Button>
          ) : null}
          {decides ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => onOpen("reject")}>
                Reject…{which}
              </Button>
              <Button size="sm" variant="primary" onClick={() => onOpen("approve")}>
                Approve…{which}
              </Button>
            </>
          ) : null}
        </span>
      </div>
    </li>
  );
}

/** One request as it was sent. The same request again keeps its key, for example after a step-up. */
function useSend(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);
  const send = async (body: string, request: (key: string) => Promise<ApiResult<unknown>>) => {
    if (busy) return;
    const key = attempt?.body === body ? attempt.key : newIdempotencyKey();
    setAttempt({ body, key });
    setBusy(true);
    setProblem(null);
    const result = await request(key);
    setBusy(false);
    if (result.ok) onDone();
    else setProblem(result.problem);
  };
  return { busy, problem, send };
}

function AskDialog({
  row,
  kind,
  onClose,
  onDone,
}: {
  row: HistoricalCase;
  kind: HandoverKind;
  onClose: () => void;
  onDone: () => void;
}) {
  const m = useLiveOrganization();
  const me = useLiveSession().user.id;
  const [members, reload] = useRead(() => listMembers(apiClient(), m.id, { limit: 100 }));
  const [lead, setLead] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ lead?: string; reason?: string }>({});
  const { busy, problem, send } = useSend(onDone);
  const submit = () => {
    const found = {
      ...(lead ? {} : { lead: "Choose who will lead the case." }),
      ...(caseReasonError(reason) ? { reason: caseReasonError(reason)! } : {}),
    };
    setErrors(found);
    if (found.lead || found.reason) {
      document.getElementById(found.lead ? "handover-lead" : "handover-reason")?.focus();
      return;
    }
    const body = { lead_id: lead, reason: caseReason(reason) };
    void send(JSON.stringify(body), (key) =>
      askForHandover(apiClient(), m.id, row.id, kind, body, key),
    );
  };
  return (
    <Dialog
      open
      onClose={() => (busy ? undefined : onClose())}
      titleId="ask-title"
      actions={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            pending={busy}
            disabled={members.state !== "done"}
            onClick={submit}
          >
            {busy ? "Sending…" : "Send request"}
          </Button>
        </>
      }
    >
      <h2 id="ask-title" className="af-panel-title">
        Ask to open this case?
      </h2>
      <div className="dialog-content">
        <p>
          A security administrator who neither asks nor would lead the case decides within 7 days.
          Until then the case stays closed
          {row.handover?.status === "pending" ? ", and this request replaces the open one" : ""}.
        </p>
        {members.state === "loading" ? (
          <Loading what="people" />
        ) : members.state === "failed" ? (
          <LiveProblem problem={members.problem} retryAfter={members.retryAfter} onRetry={reload} />
        ) : (
          <>
            <SelectField
              id="handover-lead"
              label="Lead"
              hint={
                members.data.nextCursor
                  ? "The first 100 people of the organization are listed."
                  : "Leads the case once this is approved, and adds the people who work on it."
              }
              value={lead}
              error={errors.lead}
              onChange={(e) => setLead(e.target.value)}
            >
              <option value="">Choose a person</option>
              {members.data.data.map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {memberName(p)}
                  {p.user_id === me ? " (you)" : ""}
                </option>
              ))}
            </SelectField>
            <ReasonField
              hint="Recorded with the request and shown to the person who decides."
              value={reason}
              error={errors.reason}
              onChange={setReason}
            />
          </>
        )}
        {problem ? <LiveProblem problem={problem} onRetry={submit} /> : null}
      </div>
    </Dialog>
  );
}

function DecideDialog({
  row,
  approve,
  onClose,
  onDone,
}: {
  row: HistoricalCase;
  approve: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const m = useLiveOrganization();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const { busy, problem, send } = useSend(onDone);
  const h = row.handover;
  if (!h) return null;
  const submit = () => {
    const invalid = approve ? null : caseReasonError(reason);
    setError(invalid ?? undefined);
    if (invalid) {
      document.getElementById("handover-reason")?.focus();
      return;
    }
    const decision = approve
      ? ({ approve: true } as const)
      : ({ approve: false, reason: caseReason(reason) } as const);
    void send(JSON.stringify(decision), (key) =>
      decideHandover(apiClient(), m.id, row.id, h.id, decision, key),
    );
  };
  return (
    <Dialog
      open
      onClose={() => (busy ? undefined : onClose())}
      titleId="decide-title"
      actions={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant={approve ? "primary" : "danger"} pending={busy} onClick={submit}>
            {approve ? (busy ? "Approving…" : "Approve") : busy ? "Rejecting…" : "Reject"}
          </Button>
        </>
      }
    >
      <h2 id="decide-title" className="af-panel-title">
        {approve ? "Approve this handover?" : "Reject this handover?"}
      </h2>
      <div className="dialog-content">
        {approve ? (
          <p>
            The case opens for {personName(h.lead)}, who then adds the people who work on it. It
            keeps the scope it has now, which reaches back into the personal workspace.
          </p>
        ) : (
          <>
            <p>The case stays closed. It can be asked for again.</p>
            <ReasonField
              hint="Recorded with the request."
              value={reason}
              error={error}
              onChange={setReason}
            />
          </>
        )}
        {problem ? <LiveProblem problem={problem} onRetry={submit} /> : null}
      </div>
    </Dialog>
  );
}

function ReasonField({
  hint,
  value,
  error,
  onChange,
}: {
  hint: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <TextAreaField
      id="handover-reason"
      label="Reason"
      hint={hint}
      rows={3}
      maxLength={CASE_REASON_MAX}
      value={value}
      error={error}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
