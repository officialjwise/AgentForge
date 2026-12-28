"use client";

import { FileSearch, Lock, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  TextAreaField,
} from "@agentforge/ui/react";
import { closeCase, getCase, listCases, reopenCase, type Case, type CaseStatus } from "@/api/cases";
import { apiClient, newIdempotencyKey } from "@/api/client";
import { Time } from "@/components/Time";
import { FilterSelect, NoResults } from "@/components/workspace/controls";
import { ListRow, PageHeader, Status } from "@/components/workspace/page-parts";
import {
  CASE_PURPOSES,
  CASE_REASON_MAX,
  CASE_ROLES,
  caseReason,
  caseReasonError,
} from "@/lib/live-cases";
import { allows } from "@/lib/live-sections";
import type { Problem } from "@/lib/problems";
import { PlanFull, ReasonField, useSend } from "./case-parts";
import { CasePeople } from "./case-people";
import { CaseScopePanel } from "./case-scope";
import { OldCases } from "./old-cases";
import { usePages } from "./pages";
import { useLiveOrganization } from "./settings/organization";
import { Loading, LiveProblem, useNow, useRead } from "./settings/shared";

/**
 * The live Investigations pages (3D-4): the organization's cases and one case, on the control
 * plane's own records. Evidence, timelines and custody are in the evidence vault, which is not
 * connected; the page says so and sends no request for them, because each one is an access on
 * record. Findings, hypotheses and notes have no service yet, so nothing stands in for them.
 */

const caseHref = (orgSlug: string, caseId: string) => `/${orgSlug}/investigations/${caseId}`;

const personName = (p: { name: string | null }) => p.name ?? "someone with no name on record";

/* The list -------------------------------------------------------------------------------------- */

type StatusFilter = "all" | CaseStatus;

/** `/{org}/investigations`. The API lists only the cases the person may read. */
export function LiveCases() {
  const m = useLiveOrganization();
  const [status, setStatus] = useState<StatusFilter>("open");
  return (
    <div className="stack">
      <PageHeader
        title="Investigations"
        lede="Cases, who may work on each one and what it may look at. A case is visible only to the people in it and to security administrators."
        actions={
          allows(m, "case.create") ? (
            <Link href={caseHref(m.slug, "new")} className="af-btn" data-variant="primary">
              <Plus size={16} aria-hidden="true" /> New case
            </Link>
          ) : undefined
        }
      />
      {allows(m, "case.read") ? (
        <Panel>
          <PanelBody>
            <div className="toolbar" role="group" aria-label="Filter cases">
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "open", label: "Open" },
                  { value: "closed", label: "Closed" },
                  { value: "all", label: "All" },
                ]}
              />
            </div>
          </PanelBody>
          <CaseResults
            key={status}
            status={status === "all" ? null : status}
            onClear={() => setStatus("all")}
          />
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <EmptyState icon={<Lock size={22} />} title="You are not in a case">
              Your role in {m.name} doesn’t open cases by itself. A security administrator or the
              lead of a case adds the people who work on it.
              {allows(m, "case.create")
                ? " That also holds for a case you open: you see it once somebody adds you."
                : ""}
            </EmptyState>
          </PanelBody>
        </Panel>
      )}
      {allows(m, "case.handover.read") ? <OldCases /> : null}
    </div>
  );
}

function CaseResults({ status, onClear }: { status: CaseStatus | null; onClear: () => void }) {
  const m = useLiveOrganization();
  const { first, rows, more, reload } = usePages(
    (cursor) => listCases(apiClient(), m.id, status, cursor),
    (c) => c.id,
  );
  const now = useNow();
  if (first.state === "loading")
    return (
      <PanelBody>
        <Loading what="cases" />
      </PanelBody>
    );
  if (first.state === "failed")
    return (
      <PanelBody>
        <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />
      </PanelBody>
    );
  if (rows.length === 0)
    return (
      <PanelBody>
        {status ? (
          <NoResults onClear={onClear} />
        ) : (
          <EmptyState icon={<FileSearch size={22} />} title="No cases">
            There is no case here that you can read.
          </EmptyState>
        )}
      </PanelBody>
    );
  return (
    <>
      <ul className="row-list" aria-label="Cases">
        {rows.map((c) => (
          <ListRow
            key={c.id}
            href={caseHref(m.slug, c.id)}
            title={c.title}
            aside={<Status value={c.status} />}
            meta={
              <>
                <span>{CASE_PURPOSES[c.purpose]}</span>
                <span aria-hidden="true">·</span>
                <span>{c.role ? `you: ${CASE_ROLES[c.role]}` : "you have no role in it"}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {c.member_count} {c.member_count === 1 ? "person" : "people"}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  opened <Time iso={c.created_at} now={now} /> by {personName(c.created_by)}
                </span>
              </>
            }
          />
        ))}
      </ul>
      {more ? <PanelBody>{more}</PanelBody> : null}
    </>
  );
}

/* One case ------------------------------------------------------------------------------------- */

/** `/{org}/investigations/{case}`. */
export function LiveCase({ caseId }: { caseId: string }) {
  const m = useLiveOrganization();
  const [read, reload] = useRead(() => getCase(apiClient(), m.id, caseId));
  if (read.state === "loading") return <Loading what="the case" />;
  if (read.state === "failed") {
    if (read.problem.code === "resource.not_found") return <CaseNotFound orgSlug={m.slug} />;
    return <LiveProblem problem={read.problem} retryAfter={read.retryAfter} onRetry={reload} />;
  }
  return <CaseView value={read.data} onChanged={reload} />;
}

/** The API answers the same for a case that isn't there and one the person may not read. */
function CaseNotFound({ orgSlug }: { orgSlug: string }) {
  return (
    <div className="stack">
      <PageHeader
        title="Case not found"
        lede="There is no case at this address that you can read."
      />
      <div>
        <Link href={`/${orgSlug}/investigations`} className="af-btn" data-variant="secondary">
          All investigations
        </Link>
      </div>
    </div>
  );
}

function CaseView({ value: c, onChanged }: { value: Case; onChanged: () => void }) {
  const now = useNow();
  const closed = c.status === "closed";
  return (
    <div className="stack">
      <PageHeader
        title={c.title}
        lede={c.description || undefined}
        actions={
          !closed && c.permissions.includes("case.update") ? (
            <CloseCase value={c} onClosed={onChanged} />
          ) : undefined
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={c.status} />
        <span>{CASE_PURPOSES[c.purpose]}</span>
        <span>{c.role ? `you: ${CASE_ROLES[c.role]}` : "you have no role in it"}</span>
        <span>
          opened <Time iso={c.created_at} now={now} /> by {personName(c.created_by)}
        </span>
        {c.closed_at ? (
          <span>
            closed <Time iso={c.closed_at} now={now} />
          </span>
        ) : null}
      </div>
      {closed ? <ClosedCase value={c} onReopened={onChanged} /> : null}
      {!closed && !c.scope_confirmed ? (
        <Alert tone="info" title="The scope isn’t confirmed yet">
          The evidence store hasn’t confirmed what this case may look at, so its evidence stays
          unavailable until it does.
        </Alert>
      ) : null}
      <div className="split">
        <div className="stack">
          <CaseScopePanel value={c} onChanged={onChanged} />
          <Panel>
            <PanelHeader title="Evidence" />
            <PanelBody>
              <p className="muted" style={{ margin: 0 }}>
                {closed
                  ? "No evidence can be read, verified or exported while the case is closed."
                  : "Evidence, the timeline and the record of custody open here when this workspace is connected to the evidence vault. This doesn’t mean there is none."}
              </p>
            </PanelBody>
          </Panel>
        </div>
        <div className="stack">
          {c.permissions.includes("case.member.read") ? <CasePeople value={c} /> : null}
        </div>
      </div>
    </div>
  );
}

/** Closing takes a reason and no second factor. Who may comes from the case's `permissions`. */
function CloseCase({ value: c, onClosed }: { value: Case; onClosed: () => void }) {
  const m = useLiveOrganization();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const { busy, problem, send } = useSend<Case>(onClosed);
  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(undefined);
  };
  const submit = () => {
    const invalid = caseReasonError(reason);
    setError(invalid ?? undefined);
    if (invalid) {
      document.getElementById("close-reason")?.focus();
      return;
    }
    const text = caseReason(reason);
    void send(text, (key) => closeCase(apiClient(), m.id, c.id, text, key));
  };
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Close case…
      </Button>
      <Dialog
        open={open}
        onClose={close}
        titleId="close-title"
        actions={
          <>
            <Button variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button variant="danger" pending={busy} onClick={submit}>
              {busy ? "Closing…" : "Close case"}
            </Button>
          </>
        }
      >
        <h2 id="close-title" className="af-panel-title">
          Close this case?
        </h2>
        <div className="dialog-content">
          <p>
            Its evidence can’t be read, verified or exported while it is closed, and open export
            requests lapse. The case, its scope and its people stay readable. A lead or a security
            administrator can reopen it.
          </p>
          <ReasonField
            id="close-reason"
            hint="Kept with the case’s history."
            value={reason}
            error={error}
            onChange={(text) => {
              setReason(text);
              setError(undefined);
            }}
          />
          {problem ? <LiveProblem problem={problem} onRetry={submit} /> : null}
        </div>
      </Dialog>
    </>
  );
}

/**
 * A closed case. Who may reopen it comes from the case's `permissions` (reopening is a change of
 * scope). The server asks for a recent second factor and refuses when the plan has no room (S10).
 */
function ClosedCase({ value: c, onReopened }: { value: Case; onReopened: () => void }) {
  const m = useLiveOrganization();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per reason: sent again unchanged it is the same request, for example after a step-up.
  const [attempt, setAttempt] = useState<{ reason: string; key: string } | null>(null);
  const mayReopen = c.permissions.includes("case.scope.update");
  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
    setProblem(null);
  };
  const send = async () => {
    if (busy) return;
    const invalid = caseReasonError(reason);
    setError(invalid);
    if (invalid) {
      document.getElementById("reopen-reason")?.focus();
      return;
    }
    const text = caseReason(reason);
    const key = attempt?.reason === text ? attempt.key : newIdempotencyKey();
    setAttempt({ reason: text, key });
    setBusy(true);
    setProblem(null);
    const result = await reopenCase(apiClient(), m.id, c.id, text, key);
    setBusy(false);
    if (result.ok) onReopened();
    else setProblem(result.problem);
  };
  const full = problem?.code === "entitlement.limit_reached";
  return (
    <>
      <Alert
        tone="info"
        title="This case is closed"
        actions={
          mayReopen ? (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              Reopen case…
            </Button>
          ) : undefined
        }
      >
        Its people and its scope stay readable. Its evidence can’t be read, verified or exported
        until it is reopened{mayReopen ? "" : " by its lead or a security administrator"}.
      </Alert>
      <Dialog
        open={open}
        onClose={close}
        titleId="reopen-title"
        actions={
          <>
            <Button variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" pending={busy} onClick={() => void send()}>
              {busy ? "Reopening…" : "Reopen case"}
            </Button>
          </>
        }
      >
        <h2 id="reopen-title" className="af-panel-title">
          Reopen this case?
        </h2>
        <div className="dialog-content">
          <p>
            Its evidence becomes readable again under the scope the case had, once the evidence
            store confirms it. The case counts toward the plan again.
          </p>
          <TextAreaField
            id="reopen-reason"
            label="Reason"
            hint="Kept with the case’s history."
            rows={3}
            maxLength={CASE_REASON_MAX}
            value={reason}
            error={error ?? undefined}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError(null);
            }}
          />
          {problem && full ? (
            <PlanFull problem={problem} onLeave={close} />
          ) : problem ? (
            <LiveProblem problem={problem} onRetry={() => void send()} />
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
