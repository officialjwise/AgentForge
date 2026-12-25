"use client";

import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, EmptyState, Panel, PanelBody } from "@agentforge/ui/react";
import {
  listAuditEvents,
  verifyAuditEvents,
  type AuditEvent,
  type AuditFilter,
  type AuditVerification,
} from "@/api/audit";
import { apiClient } from "@/api/client";
import { Time } from "@/components/Time";
import { FilterSelect, NoResults } from "@/components/workspace/controls";
import { DetailList, PageHeader } from "@/components/workspace/page-parts";
import {
  AUDIT_OUTCOMES,
  AUDIT_READERS_TEXT,
  AUDIT_TYPES,
  auditActionText,
  auditActorName,
  auditActorNote,
  auditDetails,
  type AuditOutcomeFilter,
  type AuditType,
} from "@/lib/live-audit";
import { allows } from "@/lib/live-sections";
import type { Problem } from "@/lib/problems";
import { useLiveOrganization } from "./settings/organization";
import { Loading, LiveProblem, useNow, useRead } from "./settings/shared";

/** How many verification calls one click makes before it offers to go on: 10,000 entries. */
export const VERIFY_CALLS_PER_CLICK = 10;

/**
 * Recent activity in the live app: the organization's audit trail, newest first, and a check that
 * the trail is whole. Both need `audit.read`. Only what the API records is shown: the preview's
 * tasks, changes, reviews, tests, deployments and findings have no service yet.
 */
export function LiveActivity() {
  const m = useLiveOrganization();
  const [type, setType] = useState<AuditType>("all");
  const [outcome, setOutcome] = useState<AuditOutcomeFilter>("all");
  const mayRead = allows(m, "audit.read");
  return (
    <div className="stack">
      <PageHeader
        title="Recent activity"
        lede="What happened in this organization, and what was refused, from its audit trail."
      />
      {mayRead ? (
        <>
          <Panel>
            <PanelBody>
              <div className="toolbar" role="group" aria-label="Filter activity">
                <FilterSelect label="Type" value={type} onChange={setType} options={AUDIT_TYPES} />
                <FilterSelect
                  label="Outcome"
                  value={outcome}
                  onChange={setOutcome}
                  options={AUDIT_OUTCOMES}
                />
              </div>
            </PanelBody>
            <ActivityResults
              key={`${type}\u0000${outcome}`}
              filter={{
                action: type === "all" ? null : type,
                outcome: outcome === "all" ? null : outcome,
              }}
              onClear={() => {
                setType("all");
                setOutcome("all");
              }}
            />
          </Panel>
          <TrailCheck />
        </>
      ) : (
        <Panel>
          <PanelBody>
            <EmptyState icon={<ShieldCheck size={22} />} title="Not available for your role">
              {AUDIT_READERS_TEXT} Ask an owner of {m.name} if you need it.
            </EmptyState>
          </PanelBody>
        </Panel>
      )}
    </div>
  );
}

/** Entries not already shown, so a page that shifted while reading does not repeat one. */
export function appendAuditEvents(
  shown: readonly AuditEvent[],
  next: readonly AuditEvent[],
): AuditEvent[] {
  const seen = new Set(shown.map((e) => e.sequence));
  return [...shown, ...next.filter((e) => !seen.has(e.sequence))];
}

function ActivityResults({ filter, onClear }: { filter: AuditFilter; onClear: () => void }) {
  const m = useLiveOrganization();
  const [first, reload] = useRead(() => listAuditEvents(apiClient(), m.id, filter));
  const [more, setMore] = useState<{ rows: AuditEvent[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreProblem, setMoreProblem] = useState<Problem | null>(null);
  const now = useNow();
  if (first.state === "loading")
    return (
      <PanelBody>
        <Loading what="activity" />
      </PanelBody>
    );
  if (first.state === "failed")
    return (
      <PanelBody>
        <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />
      </PanelBody>
    );
  const rows = more ? more.rows : first.data.data;
  const cursor = more ? more.cursor : first.data.nextCursor;
  const showMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreProblem(null);
    const result = await listAuditEvents(apiClient(), m.id, filter, cursor);
    setLoadingMore(false);
    if (result.ok)
      setMore({ rows: appendAuditEvents(rows, result.data.data), cursor: result.data.nextCursor });
    else setMoreProblem(result.problem);
  };
  const filtered = filter.action !== null || filter.outcome !== null;
  if (rows.length === 0)
    return (
      <PanelBody>
        {filtered ? (
          <NoResults onClear={onClear} />
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Nothing is recorded yet. Changes to members, teams, projects and settings appear here.
          </p>
        )}
      </PanelBody>
    );
  return (
    <>
      <PanelBody>
        <p className="text-xs muted" role="status" aria-live="polite" style={{ margin: 0 }}>
          {cursor ? `The latest ${rows.length} entries` : `${rows.length} entries`}
        </p>
      </PanelBody>
      <ul className="row-list">
        {rows.map((e) => (
          <ActivityRow key={e.sequence} entry={e} now={now} />
        ))}
      </ul>
      {moreProblem || cursor ? (
        <PanelBody>
          {moreProblem ? (
            <LiveProblem problem={moreProblem} onRetry={() => void showMore()} />
          ) : null}
          {cursor ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={loadingMore}
              onClick={() => void showMore()}
            >
              {loadingMore ? "Loading…" : "Show older entries"}
            </Button>
          ) : null}
        </PanelBody>
      ) : null}
    </>
  );
}

function ActivityRow({ entry: e, now }: { entry: AuditEvent; now: string }) {
  const refused = e.outcome === "denied";
  const text = auditActionText(e.action);
  const note = auditActorNote(e.actor);
  const name = auditActorName(e.actor);
  const details = auditDetails(e.details);
  return (
    <li className="list-row">
      <div className="min-w-0">
        <p className="break-anywhere" style={{ margin: 0 }}>
          <strong className="font-medium">{name}</strong>
          {note && note !== name ? <span className="muted"> ({note})</span> : null}{" "}
          {refused ? (
            <>
              was refused <span className="af-mono">{e.action}</span>
            </>
          ) : text ? (
            text
          ) : (
            <span className="af-mono">{e.action}</span>
          )}
        </p>
        <div className="meta-line">
          <span>
            <Time iso={e.occurred_at} now={now} />
          </span>
          {refused && e.reason_code ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                reason <span className="af-mono">{e.reason_code}</span>
              </span>
            </>
          ) : null}
        </div>
        <details className="text-sm" style={{ marginTop: "var(--af-space-2)" }}>
          <summary>Details of entry {e.sequence}</summary>
          <DetailList
            items={[
              { term: "Action", value: <span className="af-mono">{e.action}</span> },
              {
                term: "Target",
                value: (
                  <span className="af-mono break-anywhere">
                    {e.target.type} {e.target.id}
                  </span>
                ),
              },
              {
                term: "Actor",
                value: <span className="af-mono break-anywhere">{e.actor.id}</span>,
              },
              ...(e.policy_version ? [{ term: "Policy version", value: e.policy_version }] : []),
              ...(e.decision_id
                ? [{ term: "Decision", value: <span className="af-mono">{e.decision_id}</span> }]
                : []),
              {
                term: "Correlation",
                value: <span className="af-mono break-anywhere">{e.correlation_id}</span>,
              },
              {
                term: "Entry hash",
                value: <span className="af-mono break-anywhere">{e.entry_hash}</span>,
              },
              ...details.map((d) => ({
                term: d.key,
                value: <span className="break-anywhere">{d.value}</span>,
              })),
            ]}
          />
        </details>
      </div>
      <div className="list-aside">
        {refused ? <Badge tone="danger">Refused</Badge> : <Badge tone="neutral">Allowed</Badge>}
      </div>
    </li>
  );
}

/* The chain check -------------------------------------------------------------------------------- */

type Check =
  | { state: "idle" }
  | { state: "checking"; checked: number }
  | { state: "failed"; problem: Problem; checked: number }
  | {
      state: "done";
      checked: number;
      result: AuditVerification;
    };

/**
 * One click checks up to `VERIFY_CALLS_PER_CLICK` answers of the server's verification, from the
 * oldest entry, and goes on from `last` while the answer says it is not complete. It reports what
 * the server answered, and the head to note for a later check. Nothing is kept in the browser.
 */
function TrailCheck() {
  const m = useLiveOrganization();
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const run = async (from: AuditVerification["last"], checkedBefore: number) => {
    let after = from;
    let checked = checkedBefore;
    setCheck({ state: "checking", checked });
    for (let i = 0; i < VERIFY_CALLS_PER_CLICK; i++) {
      const answer = await verifyAuditEvents(apiClient(), m.id, after);
      if (!answer.ok) {
        setCheck({ state: "failed", problem: answer.problem, checked });
        return;
      }
      checked += answer.data.checked;
      if (!answer.data.valid || answer.data.complete || !answer.data.last) {
        setCheck({ state: "done", checked, result: answer.data });
        return;
      }
      after = answer.data.last;
      setCheck({ state: "checking", checked });
    }
    // The click stopped at its limit: whole so far, not complete, and it can go on from `after`.
    setCheck({
      state: "done",
      checked,
      result: {
        valid: true,
        checked: 0,
        last: after,
        first_invalid_sequence: null,
        complete: false,
        head: null,
      },
    });
  };
  const busy = check.state === "checking";
  return (
    <Panel>
      <PanelBody>
        <div className="stack" style={{ gap: "var(--af-space-3)" }}>
          <div>
            <h2 className="text-base font-medium" style={{ margin: 0 }}>
              Is the trail whole?
            </h2>
            <p className="muted text-sm" style={{ margin: "var(--af-space-1) 0 0" }}>
              Each entry carries the hash of the one before it. The check recomputes the chain on
              the server, from the oldest entry on. A trail cut or rewritten since you noted its
              head will no longer contain that head.
            </p>
          </div>
          <TrailResult check={check} />
          <div>
            {check.state === "done" && check.result.valid && !check.result.complete ? (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void run(check.result.last, check.checked)}
              >
                Go on checking
              </Button>
            ) : (
              <Button size="sm" disabled={busy} onClick={() => void run(null, 0)}>
                {busy ? "Checking…" : check.state === "idle" ? "Check the trail" : "Check again"}
              </Button>
            )}
          </div>
        </div>
      </PanelBody>
    </Panel>
  );
}

function TrailResult({ check }: { check: Check }) {
  if (check.state === "idle") return null;
  if (check.state === "checking")
    return (
      <p className="text-sm" role="status" aria-live="polite" style={{ margin: 0 }}>
        Checking… {check.checked.toLocaleString("en")} entries so far.
      </p>
    );
  if (check.state === "failed") return <LiveProblem problem={check.problem} />;
  const { result, checked } = check;
  const count = `${checked.toLocaleString("en")} ${checked === 1 ? "entry" : "entries"}`;
  if (!result.valid)
    return (
      <Alert tone="danger" title="The trail is not whole">
        The chain breaks at entry {result.first_invalid_sequence ?? "unknown"}, after {count}{" "}
        checked. Entries from there on cannot be shown to follow the ones before.
      </Alert>
    );
  if (!result.complete)
    return (
      <p className="text-sm" role="status" style={{ margin: 0 }}>
        Whole so far: {count} checked, up to entry {result.last?.sequence ?? "none"}. Go on to check
        the rest.
      </p>
    );
  return (
    <div role="status" className="stack" style={{ gap: "var(--af-space-2)" }}>
      <p className="text-sm" style={{ margin: 0 }}>
        {checked === 0 ? "The trail has no entries yet." : `The trail is whole: ${count} checked.`}
      </p>
      {result.head ? (
        <DetailList
          items={[
            { term: "Head entry", value: result.head.sequence },
            {
              term: "Head hash",
              value: <span className="af-mono break-anywhere">{result.head.entry_hash}</span>,
            },
          ]}
        />
      ) : null}
    </div>
  );
}
