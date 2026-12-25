"use client";

import { ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Panel,
  PanelBody,
  TextField,
} from "@agentforge/ui/react";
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
 * its chain of hashes is consistent. Both need `audit.read`. Only what the API records is shown: the preview's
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

/** An entry of the trail by its number and hash, as an answer names it and as a person notes it. */
type TrailLink = NonNullable<AuditVerification["last"]>;

type Check =
  | { state: "idle" }
  | { state: "checking"; checked: number }
  | { state: "failed"; problem: Problem; checked: number }
  | {
      state: "done";
      checked: number;
      result: AuditVerification;
      /** The head the person noted, when the check started from it. */
      noted: TrailLink | null;
    };

const SEQUENCE = /^[1-9][0-9]{0,17}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;

/** What is wrong with a noted head, field by field, before it is sent; the contract's patterns. */
export function notedHeadErrors(
  sequence: string,
  hash: string,
): { sequence?: string; hash?: string } {
  return {
    ...(SEQUENCE.test(sequence) ? {} : { sequence: "Enter the entry's number, such as 1042." }),
    ...(HASH.test(hash)
      ? {}
      : { hash: "Enter the hash as shown: sha256: and 64 characters 0-9 and a-f." }),
  };
}

/**
 * One click checks up to `VERIFY_CALLS_PER_CLICK` answers of the server's verification, from the
 * oldest entry or from a head the person noted, and goes on from `last` while the answer says it is
 * not complete. It reports what the server answered, and the head to note for a later check.
 * Nothing is kept in the browser.
 */
function TrailCheck() {
  const m = useLiveOrganization();
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const [sequence, setSequence] = useState("");
  const [hash, setHash] = useState("");
  const [errors, setErrors] = useState<{ sequence?: string; hash?: string }>({});
  const run = async (from: TrailLink | null, checkedBefore: number, noted: TrailLink | null) => {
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
        setCheck({ state: "done", checked, result: answer.data, noted });
        return;
      }
      after = answer.data.last;
      setCheck({ state: "checking", checked });
    }
    // The click stopped at its limit: consistent so far, not complete, and it can go on from `after`.
    setCheck({
      state: "done",
      checked,
      noted,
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
  const fromNoted = (e: FormEvent) => {
    e.preventDefault();
    if (check.state === "checking") return;
    const s = sequence.trim();
    const h = hash.trim();
    const invalid = notedHeadErrors(s, h);
    setErrors(invalid);
    if (invalid.sequence || invalid.hash) {
      document
        .getElementById(invalid.sequence ? "trail-noted-sequence" : "trail-noted-hash")
        ?.focus();
      return;
    }
    const noted = { sequence: s, entry_hash: h };
    void run(noted, 0, noted);
  };
  const busy = check.state === "checking";
  return (
    <Panel>
      <PanelBody>
        <div className="stack" style={{ gap: "var(--af-space-3)" }}>
          <div>
            <h2 className="text-base font-medium" style={{ margin: 0 }}>
              Is the chain consistent?
            </h2>
            <p className="muted text-sm" style={{ margin: "var(--af-space-1) 0 0" }}>
              Each entry carries the hash of the one before it. The check recomputes the chain on
              the server, from the oldest entry on. A consistent chain shows that no entry was
              changed without changing every later one. Whether the trail as a whole was replaced
              can be seen only against a head you noted earlier: note the head an answer shows, and
              check from it later.
            </p>
          </div>
          <TrailResult check={check} />
          <div>
            {check.state === "done" && check.result.valid && !check.result.complete ? (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void run(check.result.last, check.checked, check.noted)}
              >
                Go on checking
              </Button>
            ) : (
              <Button size="sm" disabled={busy} onClick={() => void run(null, 0, null)}>
                {busy ? "Checking…" : check.state === "idle" ? "Check the chain" : "Check again"}
              </Button>
            )}
          </div>
          <form
            className="stack"
            style={{ gap: "var(--af-space-2)" }}
            aria-labelledby="trail-noted-title"
            onSubmit={fromNoted}
            noValidate
          >
            <h3 id="trail-noted-title" className="text-sm font-medium" style={{ margin: 0 }}>
              Check from a head you noted
            </h3>
            <TextField
              id="trail-noted-sequence"
              label="Head entry"
              mono
              inputMode="numeric"
              autoComplete="off"
              value={sequence}
              maxLength={18}
              error={errors.sequence}
              onChange={(e) => setSequence(e.target.value)}
            />
            <TextField
              id="trail-noted-hash"
              label="Head hash"
              mono
              autoComplete="off"
              spellCheck={false}
              value={hash}
              maxLength={71}
              error={errors.hash}
              onChange={(e) => setHash(e.target.value)}
            />
            <div>
              <Button type="submit" size="sm" variant="secondary" disabled={busy}>
                Check from this head
              </Button>
            </div>
          </form>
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
  const { result, checked, noted } = check;
  const count = `${checked.toLocaleString("en")} ${checked === 1 ? "entry" : "entries"}`;
  // From a noted head, the server refuses it at its own number when that entry is gone or has
  // another hash: the trail was cut or rewritten since it was noted, or it was noted wrongly.
  if (!result.valid && noted && result.first_invalid_sequence === noted.sequence)
    return (
      <Alert tone="danger" title="The head you noted is not in the trail">
        Entry {noted.sequence} is gone or no longer has the hash you noted. Either the trail was cut
        or rewritten since you noted it, or the head was copied wrongly.
      </Alert>
    );
  if (!result.valid)
    return (
      <Alert tone="danger" title="The chain is not consistent">
        The chain breaks at entry {result.first_invalid_sequence ?? "unknown"}, after {count}{" "}
        checked. Entries from there on cannot be shown to follow the ones before.
      </Alert>
    );
  const where = noted ? ` from entry ${noted.sequence}` : "";
  if (!result.complete)
    return (
      <p className="text-sm" role="status" style={{ margin: 0 }}>
        Consistent so far{where}: {count} checked, up to entry {result.last?.sequence ?? "none"}. Go
        on to check the rest.
      </p>
    );
  // From a noted head the server compares that entry's stored hash and recomputes the ones after
  // it; with a consistent check from the oldest entry, an unchanged head shows the trail up to it
  // was not replaced.
  const line = !noted
    ? checked === 0
      ? "The trail has no entries yet."
      : `The chain is consistent: ${count} checked, on the server.`
    : `${
        checked === 0
          ? "The head you noted is still in the trail with the same hash, and no entry was added after it."
          : `The head you noted is still in the trail with the same hash, and the ${count} after it follow from it, checked on the server.`
      } With a consistent check from the oldest entry, this shows the trail up to that head was not replaced since you noted it.`;
  return (
    <div role="status" className="stack" style={{ gap: "var(--af-space-2)" }}>
      <p className="text-sm" style={{ margin: 0 }}>
        {line}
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
