"use client";

import { Clock, FileSearch, Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  SelectField,
  TextAreaField,
  type BadgeTone,
} from "@agentforge/ui/react";
import { ProblemNotice } from "@/components/ProblemNotice";
import { StepUpDialog } from "@/components/workspace/StepUpDialog";
import { describeProblem, type ProblemCode } from "@/lib/problems";
import { formatDate } from "@/lib/format";
import { useOrgContext, type OrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type {
  CaseHandover,
  Evidence,
  EvidenceSource,
  FindingStatus,
  Investigation,
  Severity,
  TimelineEvent,
} from "@/preview/types";
import {
  DetailList,
  FilterSelect,
  NoResults,
  NotInOrg,
  PageHeader,
  ResultCount,
  SearchBox,
  Status,
  Time,
  Toolbar,
} from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { ListRow, Pager, usePaged } from "./shared";

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/** A restricted case is visible only to its members, whatever their organization role. */
export function canSeeCase(ctx: OrgContext, inv: Investigation | undefined | null): boolean {
  if (!inv) return true;
  return !inv.restricted || inv.caseMemberIds.includes(ctx.data.currentUserId);
}

function evidenceVisible(ctx: OrgContext, ev: Evidence): boolean {
  return canSeeCase(
    ctx,
    ctx.scoped.investigations.find((i) => i.id === ev.investigationId),
  );
}

function uncertainty(ms: number | null): string {
  if (ms === null) return "unknown";
  if (ms < 1000) return `± ${ms} ms`;
  if (ms < 60_000) return `± ${Math.round(ms / 1000)} s`;
  return `± ${Math.round(ms / 60_000)} min`;
}

/* Findings ---------------------------------------------------------------------------------- */

export function Findings({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState<"all" | Severity>("all");
  const [status, setStatus] = useState<"all" | "unresolved" | FindingStatus>("unresolved");
  const all = [...ctx.scoped.findings].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      b.detectedAt.localeCompare(a.detectedAt),
  );
  const rows = all.filter(
    (f) =>
      (severity === "all" || f.severity === severity) &&
      (status === "all"
        ? true
        : status === "unresolved"
          ? f.status === "open" || f.status === "triaged"
          : f.status === status) &&
      (!query || `${f.id} ${f.title} ${f.location}`.toLowerCase().includes(query.toLowerCase())),
  );
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader
        title="Findings"
        lede="Results from secret, dependency and static scans and from runtime rules. Each finding names its source."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<ShieldCheck size={22} />} title="No findings">
              No scanner or rule has reported anything for this organization. That means nothing was
              found by the scans that ran, not that nothing is wrong.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox
                label="Search findings"
                value={query}
                onChange={setQuery}
                placeholder="ID, title or location"
              />
              <FilterSelect
                label="Severity"
                value={severity}
                onChange={setSeverity}
                options={[
                  { value: "all", label: "All severities" },
                  { value: "critical", label: "Critical" },
                  { value: "high", label: "High" },
                  { value: "medium", label: "Medium" },
                  { value: "low", label: "Low" },
                ]}
              />
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "unresolved", label: "Unresolved" },
                  { value: "all", label: "All" },
                  { value: "open", label: "Open" },
                  { value: "triaged", label: "Triaged" },
                  { value: "accepted_risk", label: "Accepted risk" },
                  { value: "false_positive", label: "False positive" },
                  { value: "fixed", label: "Fixed" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="findings" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setQuery("");
                  setSeverity("all");
                  setStatus("all");
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((f) => (
                <ListRow
                  key={f.id}
                  href={ctx.href(`findings/${f.id}`)}
                  title={
                    <>
                      <span className="af-mono subtle">{f.id.toUpperCase()}</span> {f.title}
                    </>
                  }
                  aside={
                    <span className="flex flex-wrap gap-1 justify-end">
                      <Status value={f.severity} />
                      <Status value={f.status} />
                    </span>
                  }
                  meta={
                    <>
                      <span>{f.source}</span>
                      <span aria-hidden="true">·</span>
                      <span className="af-mono break-anywhere">{f.location}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ctx.userName(f.assigneeId)}</span>
                      <span aria-hidden="true">·</span>
                      <Time iso={f.detectedAt} now={ctx.data.now} />
                    </>
                  }
                />
              ))}
            </ul>
          )}
          <Pager {...paged} label="Findings" />
        </Panel>
      )}
    </div>
  );
}

export function FindingDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const finding = ctx.scoped.findings.find((f) => f.id === params.finding);
  const [status, setStatus] = useState<FindingStatus | "">("");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  if (!finding) return <NotInOrg kind="Finding" back="findings" backLabel="All findings" />;
  const inv = ctx.scoped.investigations.find((i) => i.id === finding.investigationId);
  const project = ctx.scoped.projects.find((p) => p.id === finding.projectId);
  const triage = ctx.can("findings.triage");
  const nextStatus = (status || finding.status) as FindingStatus;
  const nextAssignee = assignee ?? finding.assigneeId ?? "";

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (
      (nextStatus === "accepted_risk" || nextStatus === "false_positive") &&
      note.trim().length < 10
    ) {
      setError(
        "Accepting a risk or marking a false positive needs a reason of at least 10 characters.",
      );
      document.getElementById("triage-note")?.focus();
      return;
    }
    setError(undefined);
    store.triageFinding(finding!.id, nextStatus, note.trim(), nextAssignee || null);
    setNote("");
    setStatus("");
    setAssignee(null);
  }

  return (
    <div className="stack">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{finding.id.toUpperCase()}</span> {finding.title}
          </>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={finding.severity} />
        <Status value={finding.status} />
        <span>{finding.source}</span>
        <span>
          detected <Time iso={finding.detectedAt} now={ctx.data.now} />
        </span>
      </div>
      <div className="split">
        <div className="stack">
          <Panel>
            <PanelHeader title="What was found" />
            <PanelBody>
              <p style={{ marginTop: 0 }}>{finding.description}</p>
              <DetailList
                items={[
                  {
                    term: "Location",
                    value: <span className="af-mono break-anywhere">{finding.location}</span>,
                  },
                  {
                    term: "Project",
                    value: project ? (
                      <Link href={ctx.href(`projects/${project.slug}`)}>{project.name}</Link>
                    ) : (
                      "Unknown"
                    ),
                  },
                  { term: "Suggested fix", value: finding.remediation },
                  { term: "Assignee", value: ctx.userName(finding.assigneeId) },
                ]}
              />
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="History" />
            <ol className="row-list">
              {finding.history.map((h, i) => (
                <li key={i} className="list-row">
                  <div className="min-w-0">
                    <div className="meta-line" style={{ marginTop: 0 }}>
                      <strong className="font-medium">{h.by}</strong>
                      <span>{h.action}</span>
                      <Time iso={h.at} now={ctx.data.now} />
                    </div>
                    {h.note ? (
                      <p className="text-sm" style={{ margin: "0.25rem 0 0" }}>
                        {h.note}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
        <div className="stack">
          {inv ? (
            <Panel>
              <PanelHeader title="Investigation" />
              <PanelBody>
                {canSeeCase(ctx, inv) && ctx.can("investigations.view") ? (
                  <Link
                    href={ctx.href(`investigations/${inv.id}`)}
                    className="af-btn"
                    data-variant="secondary"
                  >
                    <FileSearch size={16} aria-hidden="true" /> {inv.id.toUpperCase()} {inv.title}
                  </Link>
                ) : (
                  <p className="text-sm muted" style={{ margin: 0 }}>
                    Linked to an investigation you cannot open.
                  </p>
                )}
              </PanelBody>
            </Panel>
          ) : null}
          {triage ? (
            <form onSubmit={onSubmit} noValidate>
              <Panel>
                <PanelHeader title="Triage" description="Recorded in the finding's history." />
                <PanelBody>
                  <div className="stack" style={{ gap: "1rem" }}>
                    <SelectField
                      id="triage-status"
                      label="Status"
                      value={nextStatus}
                      onChange={(e) => setStatus(e.target.value as FindingStatus)}
                    >
                      <option value="open">Open</option>
                      <option value="triaged">Triaged</option>
                      <option value="accepted_risk">Accepted risk</option>
                      <option value="false_positive">False positive</option>
                      <option value="fixed">Fixed</option>
                    </SelectField>
                    <SelectField
                      id="triage-assignee"
                      label="Assignee"
                      value={nextAssignee}
                      onChange={(e) => setAssignee(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {ctx.scoped.memberships.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {ctx.userName(m.userId)}
                        </option>
                      ))}
                    </SelectField>
                    <TextAreaField
                      id="triage-note"
                      label="Note"
                      hint="Required when accepting a risk or marking a false positive."
                      rows={3}
                      value={note}
                      error={error}
                      onChange={(e) => {
                        setNote(e.target.value);
                        if (error) setError(undefined);
                      }}
                    />
                  </div>
                </PanelBody>
                <div className="form-actions">
                  <span style={{ flex: 1 }} />
                  <Button type="submit" variant="primary">
                    Save triage
                  </Button>
                </div>
              </Panel>
            </form>
          ) : (
            <Alert tone="info" title="Read-only">
              Owners, admins and security analysts can triage findings.
            </Alert>
          )}
        </div>
      </div>
    </div>
  );
}

/* Investigations ---------------------------------------------------------------------------- */

export function Investigations({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [status, setStatus] = useState<"all" | "open" | "closed">("open");
  const all = ctx.scoped.investigations;
  const rows = all.filter((i) => status === "all" || i.status === status);
  return (
    <div className="stack">
      <PageHeader
        title="Investigations"
        lede="Cases that collect findings and evidence. Restricted cases are visible only to their members."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<FileSearch size={22} />} title="No investigations">
              A case is opened from a finding when it needs a closer look.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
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
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="investigations" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults onClear={() => setStatus("all")} />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {rows.map((i) => {
                const visible = canSeeCase(ctx, i);
                return (
                  <ListRow
                    key={i.id}
                    href={ctx.href(`investigations/${i.id}`)}
                    title={
                      <>
                        <span className="af-mono subtle">{i.id.toUpperCase()}</span>{" "}
                        {visible ? i.title : "Restricted case"}
                      </>
                    }
                    aside={
                      <span className="flex flex-wrap gap-1 justify-end">
                        {i.restricted ? <Badge tone="warning">Restricted</Badge> : null}
                        <Status value={i.status} />
                      </span>
                    }
                    meta={
                      visible ? (
                        <>
                          <span>{i.findingIds.length} findings</span>
                          <span aria-hidden="true">·</span>
                          <span>{i.evidenceIds.length} evidence records</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            opened <Time iso={i.openedAt} now={ctx.data.now} /> by{" "}
                            {ctx.userName(i.openedBy)}
                          </span>
                        </>
                      ) : (
                        <span>You are not a member of this case.</span>
                      )
                    }
                  />
                );
              })}
            </ul>
          )}
        </Panel>
      )}
      <HistoricalCases />
    </div>
  );
}

const HANDOVER_REFUSALS: Record<string, string> = {
  separation_of_duties:
    "You asked for this handover or lead the case, so a security analyst who did neither decides it.",
  already_decided: "This request has been decided already.",
  request_expired: "This request expired before anyone decided it. A new request can be made.",
  personal_owner_present:
    "The person whose workspace it was is still a member: only they can ask to open it.",
  forbidden: "Your role can’t do this.",
  invalid: "Choose a lead who is a member of this organization and give a reason.",
};

const HANDOVER_STATUS: Record<CaseHandover["status"], { label: string; tone: BadgeTone }> = {
  pending: { label: "Waiting for a decision", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  replaced: { label: "Replaced by a newer request", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
};

/**
 * Cases from the time when this organization was somebody's personal workspace (owner decision P2,
 * recorded in coordination records not yet published). They are closed to everybody until a
 * handover is approved: `listHistoricalCases`, `requestCaseHandover` (the person whose workspace it
 * was), `recoverCaseHandover` (an owner, once that person has left) and `approve`/`reject` (a
 * security analyst who neither asked nor leads the case). Only that person sees a case's title.
 */
function HistoricalCases() {
  const ctx = useOrgContext();
  const store = useStore();
  const [asking, setAsking] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [lead, setLead] = useState("");
  const [reason, setReason] = useState("");
  const [refusal, setRefusal] = useState<{ caseId: string; text: string } | null>(null);
  const org = ctx.org;
  const me = ctx.data.currentUserId;
  if (!org?.convertedAt) return null;
  const formerOwnerId = org.formerOwnerId ?? null;
  const isFormerOwner = formerOwnerId === me;
  const guardian = ctx.role === "owner" || ctx.role === "security";
  if (!isFormerOwner && !guardian) return null;
  const formerPresent = ctx.scoped.memberships.some((m) => m.userId === formerOwnerId);
  const formerName = formerOwnerId ? ctx.userName(formerOwnerId) : "a former member";
  const rows = ctx.scoped.historicalCases;
  const members = ctx.scoped.memberships.map((m) => m.userId);
  const canAsk = isFormerOwner && formerPresent;
  const canRecover = ctx.role === "owner" && !formerPresent;
  const refuse = (caseId: string, code: string) =>
    setRefusal({ caseId, text: HANDOVER_REFUSALS[code] ?? HANDOVER_REFUSALS.forbidden! });
  const open = asking ? rows.find((c) => c.id === asking) : undefined;

  return (
    <Panel aria-labelledby="historical-title">
      <PanelHeader id="historical-title" title="Cases from the personal workspace" />
      <PanelBody>
        <p className="text-sm muted" style={{ margin: 0 }}>
          {org.name} was {isFormerOwner ? "your" : `${formerName}’s`} personal workspace until{" "}
          {formatDate(org.convertedAt)}. Cases that reach back into that time are closed to
          everybody{isFormerOwner ? ", you included," : ""} until a security analyst who did not ask
          approves a handover. {isFormerOwner ? "" : `Only ${formerName} sees their titles.`}
        </p>
        {!formerPresent && formerOwnerId ? (
          <p className="text-sm muted" style={{ margin: "var(--af-space-2) 0 0" }}>
            {formerName} is no longer a member, so an owner can ask in their place.
          </p>
        ) : null}
      </PanelBody>
      {rows.length === 0 ? (
        <PanelBody>
          <p className="text-sm subtle" style={{ margin: 0 }}>
            No case reaches back into that time.
          </p>
        </PanelBody>
      ) : (
        <ul className="row-list" aria-label="Cases from the personal workspace">
          {rows.map((c) => {
            const h = c.handover;
            const pending = h?.status === "pending";
            const decider =
              pending && ctx.role === "security" && h.requestedBy !== me && h.leadId !== me;
            const status = h ? HANDOVER_STATUS[h.status] : null;
            return (
              <li key={c.id} className="list-row">
                <div className="min-w-0">
                  <span className="historical-title">
                    <Lock size={14} aria-hidden="true" className="subtle" />{" "}
                    <span className="af-mono subtle">{c.id.toUpperCase()}</span>{" "}
                    {isFormerOwner
                      ? c.title
                      : "Title visible only to the person whose workspace it was"}
                  </span>
                  <span className="meta-line">
                    <span>
                      opened <Time iso={c.createdAt} now={ctx.data.now} />
                    </span>
                    {h ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {h.recovery ? "asked in the owner’s place" : "asked"} by{" "}
                          {ctx.userName(h.requestedBy)}, lead {ctx.userName(h.leadId)}
                        </span>
                        {pending ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              expires <Time iso={h.expiresAt} now={ctx.data.now} />
                            </span>
                          </>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>No handover asked for</span>
                      </>
                    )}
                  </span>
                  {h ? <span className="meta-line">Reason: {h.reason}</span> : null}
                  {h?.status === "rejected" && h.decisionReason ? (
                    <span className="meta-line">
                      Rejected by {h.decidedBy ? ctx.userName(h.decidedBy) : "a security analyst"}:{" "}
                      {h.decisionReason}
                    </span>
                  ) : null}
                  {refusal?.caseId === c.id ? (
                    <p className="af-error" role="alert">
                      {refusal.text}
                    </p>
                  ) : null}
                </div>
                <div className="list-aside historical-aside">
                  <span className="flex flex-wrap gap-1 justify-end">
                    {h?.recovery ? <Badge tone="info">Recovery</Badge> : null}
                    {status ? (
                      <Badge tone={status.tone}>{status.label}</Badge>
                    ) : (
                      <Badge tone="neutral">Closed</Badge>
                    )}
                  </span>
                  <span className="flex flex-wrap gap-2 justify-end">
                    {canAsk || canRecover ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setRefusal(null);
                          setLead(canAsk ? me : (members.find((u) => u !== me) ?? me));
                          setReason("");
                          setAsking(c.id);
                        }}
                      >
                        {canRecover
                          ? "Ask in their place…"
                          : pending
                            ? "Ask again…"
                            : "Ask to open…"}
                        <span className="af-sr-only"> {c.id.toUpperCase()}</span>
                      </Button>
                    ) : null}
                    {decider ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setRefusal(null);
                            setReason("");
                            setRejecting(c.id);
                          }}
                        >
                          Reject…<span className="af-sr-only"> {c.id.toUpperCase()}</span>
                        </Button>
                        <ApproveHandover caseId={c.id} onRefused={(code) => refuse(c.id, code)} />
                      </>
                    ) : null}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <StepUpDialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={canRecover ? "Ask to open this case in the owner’s place" : "Ask to open this case"}
        confirmLabel="Send request"
        confirmDisabled={!reason.trim() || !lead}
        action="Asking for a handover"
        onConfirm={() => {
          if (!open) return;
          const r = store.requestCaseHandover(open.id, lead, reason, ctx.role);
          if (!r.ok) refuse(open.id, r.reason);
        }}
      >
        <p>
          A security analyst who did not ask decides within 7 days. Until then the case stays closed
          {open?.handover?.status === "pending"
            ? ", and this request replaces the pending one"
            : ""}
          .
        </p>
        <SelectField label="Lead" value={lead} onChange={(e) => setLead(e.target.value)}>
          {members.map((u) => (
            <option key={u} value={u}>
              {ctx.userName(u)}
              {u === me ? " (you)" : ""}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label="Reason"
          hint="Recorded with the request and shown to the person who decides."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
        />
      </StepUpDialog>
      <StepUpDialog
        open={rejecting !== null}
        onClose={() => setRejecting(null)}
        title="Reject this handover?"
        confirmLabel="Reject"
        danger
        confirmDisabled={!reason.trim()}
        action="Deciding a handover"
        onConfirm={() => {
          if (!rejecting) return;
          const r = store.decideCaseHandover(rejecting, "reject", ctx.role, reason);
          if (!r.ok) refuse(rejecting, r.reason);
        }}
      >
        <p>The case stays closed. The person who asked sees your reason.</p>
        <TextAreaField
          label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
        />
      </StepUpDialog>
    </Panel>
  );
}

function ApproveHandover({
  caseId,
  onRefused,
}: {
  caseId: string;
  onRefused: (code: string) => void;
}) {
  const ctx = useOrgContext();
  const store = useStore();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        Approve…<span className="af-sr-only"> {caseId.toUpperCase()}</span>
      </Button>
      <StepUpDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Approve this handover?"
        confirmLabel="Approve"
        action="Deciding a handover"
        onConfirm={() => {
          const r = store.decideCaseHandover(caseId, "approve", ctx.role);
          if (!r.ok) onRefused(r.reason);
        }}
      >
        <p>
          The case opens for its lead, who then adds the people who work on it. Evidence from the
          personal-workspace time becomes part of it.
        </p>
      </StepUpDialog>
    </>
  );
}

export function InvestigationDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const inv = ctx.scoped.investigations.find((i) => i.id === params.investigation);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  if (!inv)
    return <NotInOrg kind="Investigation" back="investigations" backLabel="All investigations" />;

  if (!canSeeCase(ctx, inv)) {
    return (
      <div className="stack" style={{ maxWidth: "44rem" }}>
        <EmptyState
          headingLevel={1}
          icon={<Lock size={22} />}
          title="This case is restricted"
          actions={
            inv.accessRequested ? (
              <Badge tone="info">Access requested</Badge>
            ) : (
              <Button variant="primary" onClick={() => store.requestCaseAccess(inv.id)}>
                Request access
              </Button>
            )
          }
        >
          {inv.id.toUpperCase()} is visible only to its case members. Your organization role does
          not grant access to restricted cases. A case owner decides on requests.
        </EmptyState>
        <p className="text-xs subtle" style={{ textAlign: "center" }}>
          Nothing about the case is sent to your browser: not its title, findings or evidence.
        </p>
        <div style={{ textAlign: "center" }}>
          <Link href={ctx.href("investigations")}>Back to investigations</Link>
        </div>
      </div>
    );
  }

  const findings = ctx.scoped.findings.filter((f) => inv.findingIds.includes(f.id));
  const evidence = ctx.scoped.evidence.filter((e) => inv.evidenceIds.includes(e.id));
  const missing = evidence.filter((e) => !e.available);
  const evidenceLocked = inv.status === "closed" || inv.scopeConfirmed === false;

  function onAdd(e: FormEvent) {
    e.preventDefault();
    if (!note.trim()) {
      setError("Write a note first.");
      document.getElementById("case-note")?.focus();
      return;
    }
    store.addInvestigationNote(inv!.id, note.trim());
    setNote("");
    setError(undefined);
  }

  return (
    <div className="stack">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{inv.id.toUpperCase()}</span> {inv.title}
          </>
        }
        lede={inv.summary}
        actions={
          <Link
            href={ctx.href(`timeline?investigation=${inv.id}`)}
            className="af-btn"
            data-variant="primary"
          >
            <Clock size={16} aria-hidden="true" /> Open timeline
          </Link>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={inv.status} />
        {inv.restricted ? <Badge tone="warning">Restricted</Badge> : null}
        <span>
          opened <Time iso={inv.openedAt} now={ctx.data.now} /> by {ctx.userName(inv.openedBy)}
        </span>
        <span>members {inv.caseMemberIds.map((id) => ctx.userName(id)).join(", ")}</span>
      </div>
      {inv.status === "closed" ? <ClosedCase caseId={inv.id} /> : null}
      {inv.status !== "closed" && inv.scopeConfirmed === false ? (
        // State S9: until the evidence store confirms the new scope, nothing of the evidence is
        // shown, neither the old scope's records nor "none".
        <Alert tone="info" title="The new scope isn’t confirmed yet">
          The evidence store hasn’t confirmed this case’s latest scope, so its evidence stays
          unavailable until it does. Open export requests have lapsed.
        </Alert>
      ) : null}
      {missing.length && !evidenceLocked ? (
        <Alert
          tone="warning"
          title={`${missing.length} evidence ${missing.length === 1 ? "record is" : "records are"} missing`}
        >
          Gaps are shown, not filled in. Conclusions that depend on missing records stay uncertain.
        </Alert>
      ) : null}
      <div className="split">
        <div className="stack">
          <Panel>
            <PanelHeader
              title="Hypotheses"
              description="Explanations under consideration, each with the evidence it rests on. None is a conclusion."
            />
            {inv.hypotheses.length === 0 ? (
              <PanelBody>
                <p className="muted">No hypotheses recorded.</p>
              </PanelBody>
            ) : (
              <ul className="row-list">
                {inv.hypotheses.map((h, i) => (
                  <li key={i} className="list-row">
                    <div className="min-w-0">
                      <p style={{ margin: 0 }}>{h.text}</p>
                      <div className="meta-line">
                        <Badge
                          tone={
                            h.confidence === "high"
                              ? "success"
                              : h.confidence === "medium"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {h.confidence} confidence
                        </Badge>
                        {h.evidenceIds.map((id) => (
                          <Link
                            key={id}
                            className="af-mono text-xs"
                            href={ctx.href(`evidence/${id}`)}
                          >
                            {id.toUpperCase()}
                          </Link>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel>
            <PanelHeader title="Case notes" />
            {inv.notes.length === 0 ? (
              <PanelBody>
                <p className="muted">No notes yet.</p>
              </PanelBody>
            ) : (
              <ul className="row-list">
                {inv.notes.map((n, i) => (
                  <li key={i} className="list-row">
                    <div className="min-w-0">
                      <div className="meta-line" style={{ marginTop: 0 }}>
                        <strong className="font-medium">{n.by}</strong>
                        <Time iso={n.at} now={ctx.data.now} />
                      </div>
                      <p className="text-sm" style={{ margin: "0.25rem 0 0" }}>
                        {n.body}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {ctx.can("findings.triage") ? (
              <form onSubmit={onAdd} noValidate className="panel-form">
                <TextAreaField
                  id="case-note"
                  label="Add a note"
                  rows={3}
                  value={note}
                  error={error}
                  onChange={(e) => {
                    setNote(e.target.value);
                    if (error) setError(undefined);
                  }}
                />
                <div>
                  <Button type="submit" variant="secondary">
                    Add note
                  </Button>
                </div>
              </form>
            ) : null}
          </Panel>
        </div>
        <div className="stack">
          <Panel>
            <PanelHeader title="Findings" />
            {findings.length ? (
              <ul className="row-list">
                {findings.map((f) => (
                  <ListRow
                    key={f.id}
                    href={ctx.href(`findings/${f.id}`)}
                    title={f.title}
                    aside={<Status value={f.severity} />}
                  />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No findings linked.</p>
              </PanelBody>
            )}
          </Panel>
          <Panel>
            <PanelHeader
              title="Evidence"
              actions={
                <Link className="text-sm" href={ctx.href(`evidence?investigation=${inv.id}`)}>
                  All for this case
                </Link>
              }
            />
            {evidenceLocked ? (
              <PanelBody>
                <p className="muted" style={{ margin: 0 }}>
                  {inv.status === "closed"
                    ? "No evidence can be read, verified or exported while the case is closed."
                    : "Unavailable until the evidence store confirms the scope. This doesn’t mean there is none."}
                </p>
              </PanelBody>
            ) : evidence.length ? (
              <ul className="row-list">
                {evidence.map((e) => (
                  <EvidenceRow key={e.id} ev={e} />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No evidence linked.</p>
              </PanelBody>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/**
 * A closed case: its members and the record of custody stay readable; its evidence doesn't. A
 * security analyst can reopen it with a recent second factor (`reopenCase`), and the plan needs room
 * for it, since it counts again (state S10).
 */
function ClosedCase({ caseId }: { caseId: string }) {
  const ctx = useOrgContext();
  const store = useStore();
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState<ProblemCode | null>(null);
  const reopener = ctx.role === "security";
  const view = refused
    ? describeProblem({
        type: "about:blank",
        title: "",
        status: 403,
        code: refused,
        retryable: false,
        correlation_id: "corr_sample_0003",
      })
    : null;
  return (
    <>
      <Alert
        tone="info"
        title="This case is closed"
        actions={
          reopener ? (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              Reopen case…
            </Button>
          ) : undefined
        }
      >
        Its members and the record of custody stay readable. Its evidence can’t be read, verified or
        exported until it is reopened{reopener ? "" : " by a security analyst"}.
      </Alert>
      {view ? (
        <ProblemNotice
          view={
            refused === "entitlement.limit_reached"
              ? { ...view, title: "Your plan has no room for another case" }
              : view
          }
          actions={
            refused === "entitlement.limit_reached" ? (
              <Link
                href={`${ctx.href("")}?settings=usage`}
                className="af-btn"
                data-variant="secondary"
                data-size="sm"
              >
                See plan limits
              </Link>
            ) : undefined
          }
        />
      ) : null}
      <StepUpDialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Reopen ${caseId.toUpperCase()}?`}
        confirmLabel="Reopen case"
        action="Reopening a case"
        onConfirm={() => {
          const r = store.reopenCase(caseId, ctx.role);
          setRefused(r.ok ? null : r.code);
        }}
      >
        <p>
          Its evidence becomes readable again under the scope the case had, and the case counts
          toward the plan again.
        </p>
      </StepUpDialog>
    </>
  );
}

/* Evidence ---------------------------------------------------------------------------------- */

function EvidenceRow({ ev }: { ev: Evidence }) {
  const ctx = useOrgContext();
  return (
    <ListRow
      href={ctx.href(`evidence/${ev.id}`)}
      title={
        <>
          <span className="af-mono subtle">{ev.id.toUpperCase()}</span> {ev.title}
        </>
      }
      aside={
        ev.available ? (
          <Badge tone="neutral">Recorded</Badge>
        ) : (
          <Badge tone="warning">Missing</Badge>
        )
      }
      meta={
        <>
          <span>{ev.source}</span>
          <span aria-hidden="true">·</span>
          <span>
            {ev.collectedAt ? (
              <Time iso={ev.collectedAt} now={ctx.data.now} />
            ) : (
              "no collection time"
            )}
          </span>
          <span aria-hidden="true">·</span>
          <span>time {uncertainty(ev.timeUncertaintyMs)}</span>
        </>
      }
    />
  );
}

const SOURCES: readonly { value: "all" | EvidenceSource; label: string }[] = [
  { value: "all", label: "All sources" },
  { value: "agent tool log", label: "Agent tool log" },
  { value: "git provider", label: "Git provider" },
  { value: "ci system", label: "CI system" },
  { value: "runtime sensor", label: "Runtime sensor" },
  { value: "cloud audit", label: "Cloud audit" },
];

export function EvidenceList({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const search = useSearchParams();
  const router = useRouter();
  const [source, setSource] = useState<"all" | EvidenceSource>("all");
  const [availability, setAvailability] = useState<"all" | "recorded" | "missing">("all");
  const task = search.get("task");
  const investigation = search.get("investigation");
  const visible = ctx.scoped.evidence.filter((e) => evidenceVisible(ctx, e));
  const hidden = ctx.scoped.evidence.length - visible.length;
  const rows = visible.filter(
    (e) =>
      (!task || e.taskId === task) &&
      (!investigation || e.investigationId === investigation) &&
      (source === "all" || e.source === source) &&
      (availability === "all" || (availability === "recorded" ? e.available : !e.available)),
  );
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader
        title="Evidence"
        lede="Records collected from tools, Git, CI, runtime sensors and cloud audit, each with its custody and gaps."
        entry={entryById(entryId)}
      />
      <Alert tone="info" title="Synthetic records, not evidence">
        Every record here is sample data. Digests are placeholders, nothing can be verified, and no
        sensor or cloud audit runs in this preview.
      </Alert>
      {task || investigation ? (
        <div className="filter-chip-row">
          <span className="text-sm">
            Showing records for{" "}
            <strong className="af-mono">{(task ?? investigation)!.toUpperCase()}</strong>
          </span>
          <Button size="sm" variant="ghost" onClick={() => router.push(ctx.href("evidence"))}>
            Show all
          </Button>
        </div>
      ) : null}
      {visible.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<ShieldAlert size={22} />} title="No evidence records">
              Records appear when tasks run, code is pushed or builds complete.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <FilterSelect label="Source" value={source} onChange={setSource} options={SOURCES} />
              <FilterSelect
                label="Availability"
                value={availability}
                onChange={setAvailability}
                options={[
                  { value: "all", label: "All" },
                  { value: "recorded", label: "Recorded" },
                  { value: "missing", label: "Missing (gaps)" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={visible.length} noun="records" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setSource("all");
                  setAvailability("all");
                  router.push(ctx.href("evidence"));
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((e) => (
                <EvidenceRow key={e.id} ev={e} />
              ))}
            </ul>
          )}
          <Pager {...paged} label="Evidence" />
          {hidden > 0 ? (
            <div className="panel-foot text-xs subtle">
              {hidden} {hidden === 1 ? "record belongs" : "records belong"} to restricted cases and{" "}
              {hidden === 1 ? "is" : "are"} not listed.
            </div>
          ) : null}
        </Panel>
      )}
    </div>
  );
}

export function EvidenceDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const ev = ctx.scoped.evidence.find((e) => e.id === params.evidence);
  if (!ev || !evidenceVisible(ctx, ev))
    return <NotInOrg kind="Evidence record" back="evidence" backLabel="All evidence" />;
  const inv = ctx.scoped.investigations.find((i) => i.id === ev.investigationId);
  const task = ctx.scoped.tasks.find((t) => t.id === ev.taskId);
  return (
    <div className="stack">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{ev.id.toUpperCase()}</span> {ev.title}
          </>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        {ev.available ? (
          <Badge tone="neutral">Recorded</Badge>
        ) : (
          <Badge tone="warning">Missing</Badge>
        )}
        <span>{ev.source}</span>
        {inv ? (
          <Link href={ctx.href(`investigations/${inv.id}`)}>{inv.id.toUpperCase()}</Link>
        ) : null}
        {task ? (
          <Link href={ctx.href(`tasks/${task.id}`)}>Task {task.id.toUpperCase()}</Link>
        ) : null}
      </div>
      {ev.gaps.length ? (
        <Alert tone="warning" title="Known gaps">
          <ul>
            {ev.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <div className="split">
        <Panel>
          <PanelHeader title="Record" />
          <PanelBody>
            <DetailList
              items={[
                {
                  term: "Collected",
                  value: ev.collectedAt ? (
                    <>
                      <time dateTime={ev.collectedAt}>{formatDate(ev.collectedAt)}</time>{" "}
                      <span className="subtle">({uncertainty(ev.timeUncertaintyMs)})</span>
                    </>
                  ) : (
                    <span className="subtle">Unknown: not collected</span>
                  ),
                },
                {
                  term: "Digest",
                  value: <span className="af-mono break-anywhere">{ev.digest}</span>,
                },
                {
                  term: "Integrity verification",
                  value: (
                    <span>
                      Unavailable:{" "}
                      <span className="muted">
                        the evidence service is not connected, so no signature or hash chain can be
                        checked.
                      </span>
                    </span>
                  ),
                },
                { term: "Redaction", value: ev.redaction },
              ]}
            />
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader
            title="Chain of custody"
            description="Who handled the record, when and why."
          />
          {ev.custody.length === 0 ? (
            <PanelBody>
              <p className="muted">No custody entries: the record was never collected.</p>
            </PanelBody>
          ) : (
            <ol className="row-list">
              {ev.custody.map((c, i) => (
                <li key={i} className="list-row">
                  <div className="min-w-0">
                    <div className="meta-line" style={{ marginTop: 0 }}>
                      <strong className="font-medium">{c.actor}</strong>
                      <span>{c.action}</span>
                      <Time iso={c.at} now={ctx.data.now} />
                    </div>
                    {c.note ? (
                      <p className="text-sm" style={{ margin: "0.25rem 0 0" }}>
                        {c.note}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  );
}

/* Timeline ---------------------------------------------------------------------------------- */

export function TimelineScreen({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const search = useSearchParams();
  const router = useRouter();
  const investigation = search.get("investigation") ?? "all";
  const [relation, setRelation] = useState<"all" | TimelineEvent["relation"]>("all");
  const cases = ctx.scoped.investigations.filter((i) => canSeeCase(ctx, i));
  const hiddenCases = ctx.scoped.investigations.length - cases.length;
  const visible = ctx.scoped.timeline.filter((t) =>
    canSeeCase(
      ctx,
      ctx.scoped.investigations.find((i) => i.id === t.investigationId),
    ),
  );
  const rows = visible
    .filter(
      (t) =>
        (investigation === "all" || t.investigationId === investigation) &&
        (relation === "all" || t.relation === relation),
    )
    .sort((a, b) => (a.at === null ? 1 : b.at === null ? -1 : a.at.localeCompare(b.at)));
  const timed = rows.filter((r) => r.at !== null);
  const untimed = rows.filter((r) => r.at === null);
  return (
    <div className="stack">
      <PageHeader
        title="Timeline"
        lede="Events in time order, with each time's uncertainty. Order between close events with overlapping uncertainty is not known."
        entry={entryById(entryId)}
      />
      {visible.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<Clock size={22} />} title="No timeline events">
              Events appear once an investigation has evidence.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <FilterSelect
                label="Investigation"
                value={investigation}
                onChange={(v) =>
                  router.replace(
                    v === "all" ? ctx.href("timeline") : ctx.href(`timeline?investigation=${v}`),
                    { scroll: false },
                  )
                }
                options={[
                  { value: "all", label: "All cases you can see" },
                  ...cases.map((i) => ({ value: i.id, label: `${i.id.toUpperCase()} ${i.title}` })),
                ]}
              />
              <FilterSelect
                label="Relationship"
                value={relation}
                onChange={setRelation}
                options={[
                  { value: "all", label: "All" },
                  { value: "observed", label: "Observed" },
                  { value: "corroborated", label: "Corroborated" },
                  { value: "inferred", label: "Inferred" },
                  { value: "unknown", label: "Unknown" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={visible.length} noun="events" />
            <p className="text-xs muted" style={{ margin: 0 }}>
              <strong>Observed</strong>: recorded by the source. <strong>Corroborated</strong>:
              matched by an independent source. <strong>Inferred</strong>: deduced, not recorded.
              Time proximity alone never establishes cause.
            </p>
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setRelation("all");
                  router.replace(ctx.href("timeline"));
                }}
              />
            </PanelBody>
          ) : (
            <>
              <ol className="timeline" aria-label="Events with known times">
                {timed.map((t) => (
                  <TimelineItem key={t.id} event={t} />
                ))}
              </ol>
              {untimed.length ? (
                <>
                  <h2 className="timeline-subhead">Time unknown</h2>
                  <p
                    className="text-sm muted"
                    style={{ margin: "0 var(--af-panel-padding) 0.5rem" }}
                  >
                    These events have no reliable time, so they are listed apart rather than guessed
                    into place.
                  </p>
                  <ol className="timeline" aria-label="Events without a known time">
                    {untimed.map((t) => (
                      <TimelineItem key={t.id} event={t} />
                    ))}
                  </ol>
                </>
              ) : null}
            </>
          )}
          {hiddenCases > 0 ? (
            <div className="panel-foot text-xs subtle">
              Events from {hiddenCases} restricted {hiddenCases === 1 ? "case are" : "cases are"}{" "}
              not shown.
            </div>
          ) : null}
        </Panel>
      )}
    </div>
  );
}

function TimelineItem({ event: t }: { event: TimelineEvent }) {
  const ctx = useOrgContext();
  return (
    <li className="timeline-item" data-relation={t.relation}>
      <span className="timeline-dot" aria-hidden="true" />
      <div className="min-w-0">
        <div className="meta-line" style={{ marginTop: 0 }}>
          {t.at ? (
            <time dateTime={t.at} className="af-mono text-xs">
              {formatDate(t.at)}
            </time>
          ) : (
            <span className="text-xs subtle">Time unknown</span>
          )}
          {t.at ? <span className="text-xs subtle">{uncertainty(t.uncertaintyMs)}</span> : null}
          <Badge
            tone={
              t.relation === "corroborated"
                ? "success"
                : t.relation === "observed"
                  ? "info"
                  : t.relation === "inferred"
                    ? "warning"
                    : "neutral"
            }
          >
            {t.relation}
          </Badge>
          {t.ordering !== "observed" ? (
            <span className="text-xs subtle">order {t.ordering}</span>
          ) : null}
        </div>
        <p style={{ margin: "0.25rem 0 0" }}>
          <strong className="font-medium">{t.actor}</strong>: {t.summary}
        </p>
        <div className="meta-line">
          <span>{t.source}</span>
          {t.evidenceId ? (
            <Link className="af-mono" href={ctx.href(`evidence/${t.evidenceId}`)}>
              {t.evidenceId.toUpperCase()}
            </Link>
          ) : (
            <span>no evidence record</span>
          )}
        </div>
      </div>
    </li>
  );
}
