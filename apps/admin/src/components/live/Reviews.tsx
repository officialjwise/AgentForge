"use client";

import { ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, EmptyState, Panel, SelectField, TextAreaField } from "@agentforge/ui/react";
import {
  completeReview,
  listReviews,
  REVIEW_VIEWS,
  type Review,
  type ReviewResult,
  type ReviewView,
} from "@/api/reviews";
import type { StaffSession } from "@/api/session";
import { oneLine } from "@/lib/change-words";
import { formatUtc } from "@/lib/format";
import {
  actionWords,
  kindWords,
  noteError,
  refusal,
  RESULTS,
  resultWords,
  reviewed,
} from "@/lib/review-words";
import { TabPanel, Tabs } from "../ui/Tabs";
import { personName } from "./Approvals";
import { Loading, PageTitle, ReadProblem, usePages } from "./reading";
import { Answered, SendDialog, type Sending } from "./SendDialog";

const VIEWS: Record<ReviewView, { label: string; empty: string }> = {
  open: { label: "To review", empty: "Nothing waits for a review." },
  completed: { label: "Reviewed", empty: "Nobody has reviewed anything yet." },
};

const target = (r: Review) => `${r.target.type.replace(/_/g, " ")} ${r.target.id}`;

function ReviewDialog({ review, ...sending }: Sending<Review> & { review: Review }) {
  const [result, setResult] = useState<ReviewResult | "">("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const said = oneLine(note);
  return (
    <SendDialog
      {...sending}
      title="Review this?"
      about={
        <>
          <p className="break-anywhere">
            <strong>{actionWords(review.action)}</strong>: {target(review)}
          </p>
          <p>Your result and your note are recorded. Nothing else changes.</p>
        </>
      }
      button="Record the review"
      variant="primary"
      noun="review"
      readAgain="Read the list again"
      refusal={refusal}
      check={() => {
        setTouched(true);
        return result === "" || noteError(note) ? null : `${result} ${said}`;
      }}
      // `check` lets nothing through without a result.
      send={(key) =>
        completeReview({ id: review.id, result: result as ReviewResult, note: said, key })
      }
    >
      <SelectField
        label="Result"
        value={result}
        error={touched && result === "" ? "Choose a result." : undefined}
        disabled={sending.busy}
        onChange={(e) => setResult(e.target.value as ReviewResult | "")}
      >
        <option value="">Choose…</option>
        {RESULTS.map((id) => (
          <option key={id} value={id}>
            {resultWords(id).label}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label={result === "follow_up" ? "What remains to be done" : "What you looked at"}
        hint="It stays in the audit trail, and staff who may read the reviews can read it. No secrets and no customer content."
        rows={3}
        value={note}
        error={touched ? noteError(note) : undefined}
        readOnly={sending.busy}
        onChange={(e) => setNote(e.target.value)}
      />
    </SendDialog>
  );
}

function Row({
  review: r,
  own,
  sending,
  waiting,
  answered,
  onReview,
}: {
  review: Review;
  /** The person who is signed in did it. */
  own: boolean;
  /** The review of this one is on its way. */
  sending: boolean;
  /** Another review is on its way, so none can start here. */
  waiting: boolean;
  /** Reviewed on this page just now. */
  answered: boolean;
  onReview: () => void;
}) {
  const result = r.result ? resultWords(r.result) : null;
  return (
    <li>
      {answered ? (
        <div className="live-pad">
          <Answered {...reviewed(r)} />
        </div>
      ) : null}
      <div className="row-link row-wrap">
        <div className="row-main">
          <p className="row-title">{actionWords(r.action)}</p>
          <p className="row-sub">{target(r)}</p>
          {r.tenant_id ? <p className="row-sub">Organization {r.tenant_id}</p> : null}
          <p className="row-sub">
            {r.actor ? `${personName(r.actor)}, ` : ""}
            {formatUtc(r.created_at)}
          </p>
          <p className="row-sub">
            Audit entry {r.audit_id}
            {r.approval_id ? (
              <>
                {" · "}
                <Link href={`/approvals/${r.approval_id}`} prefetch={false}>
                  See the request
                </Link>
              </>
            ) : null}
          </p>
          {r.reviewed_at ? (
            <p className="row-sub">
              Reviewed{r.reviewed_by ? ` by ${personName(r.reviewed_by)}` : ""} at{" "}
              {formatUtc(r.reviewed_at)}
              {r.note ? `: ${r.note}` : ""}
            </p>
          ) : own ? (
            <p className="row-sub">You did this, so somebody else has to review it.</p>
          ) : null}
        </div>
        <span className="chip-list">
          <Badge>{kindWords(r.kind)}</Badge>
          {result ? <Badge tone={result.tone}>{result.label}</Badge> : null}
          {r.can_complete ? (
            <Button size="sm" pending={sending} disabled={waiting} onClick={onReview}>
              Review
              <span className="af-sr-only">
                {" "}
                {actionWords(r.action)}, {target(r)}
              </span>
            </Button>
          ) : null}
        </span>
      </div>
    </li>
  );
}

interface Opening {
  count: number;
  review: Review;
  confirmFirst: boolean;
  open: boolean;
}

function ReviewList({
  view,
  session,
  onStale,
}: {
  view: ReviewView;
  session: StaffSession;
  /** Things may not be as the list shows them, so it has to be read from the start. */
  onStale: () => void;
}) {
  const { rows, busy, problem, more, again } = usePages((cursor) => listReviews(view, cursor));
  // What the API answered to the reviews of this page. The list is not read again for it.
  const [answers, setAnswers] = useState<Record<string, Review>>({});
  const [opening, setOpening] = useState<Opening | null>(null);
  const [running, setRunning] = useState(false);
  const nothing = rows.length === 0;
  if (nothing && busy) return <Loading what="reviews" />;
  if (nothing && problem)
    return <ReadProblem problem={problem} what="the reviews" onAgain={again} />;
  if (nothing)
    return (
      <EmptyState icon={<ClipboardCheck size={20} />} title="Nothing here" headingLevel={3}>
        {VIEWS[view].empty}
      </EmptyState>
    );
  const { fresh_until: fresh, window_seconds } = session.step_up;
  const show = (open: boolean) => setOpening((now) => now && { ...now, open });
  const start = (review: Review) =>
    setOpening({
      count: (opening?.count ?? 0) + 1,
      review,
      confirmFirst: !fresh || Date.parse(fresh) <= Date.now(),
      open: true,
    });
  return (
    <>
      {/* Before the answer: a dialog has to be closed before anything outside it can take the focus. */}
      {opening ? (
        <ReviewDialog
          key={opening.count}
          review={opening.review}
          confirmFirst={opening.confirmFirst}
          minutes={Math.floor(window_seconds / 60)}
          open={opening.open}
          busy={running}
          onClose={(stale) => (stale ? onStale() : show(false))}
          onSend={() => setRunning(true)}
          onDone={(next) => {
            setRunning(false);
            setAnswers((before) => ({ ...before, [opening.review.id]: next }));
            show(false);
          }}
          onProblem={() => {
            setRunning(false);
            show(true);
          }}
        />
      ) : null}
      {running ? (
        <p role="status" className="live-pad">
          Your review is on its way…
        </p>
      ) : null}
      <ul className="row-list">
        {rows.map((r) => (
          <Row
            key={r.id}
            review={answers[r.id] ?? r}
            own={r.actor?.staff_id === session.staff.id}
            sending={running && opening?.review.id === r.id}
            waiting={running && opening?.review.id !== r.id}
            answered={Object.hasOwn(answers, r.id)}
            onReview={() => start(r)}
          />
        ))}
      </ul>
      {problem ? (
        <ReadProblem problem={problem} what="the next reviews" onAgain={again} />
      ) : more ? (
        <div className="live-pad">
          <Button pending={busy} onClick={more}>
            Show more
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** What was done at once or by one person alone, for somebody else to look at afterwards. */
export function Reviews({ session }: { session: StaffSession }) {
  const router = useRouter();
  const wanted = useSearchParams().get("view");
  const view = REVIEW_VIEWS.find((v) => v === wanted) ?? "open";
  const [reading, setReading] = useState(0);
  return (
    <div className="stack">
      <PageTitle
        title="Reviews"
        above={
          <Link href="/approvals" prefetch={false}>
            Approvals
          </Link>
        }
        lede="Some things happen at once, or one person does them alone. Somebody else looks at them here afterwards."
      />
      <Panel aria-labelledby="reviews-list" className="panel-flush">
        <h2 id="reviews-list" className="af-sr-only">
          Reviews, newest first
        </h2>
        <Tabs
          idBase="reviews"
          label="Which reviews"
          tabs={REVIEW_VIEWS.map((id) => ({ id, label: VIEWS[id].label }))}
          value={view}
          onChange={(id) => router.replace(`/approvals/reviews?view=${id}`, { scroll: false })}
        />
        <TabPanel idBase="reviews" id={view} value={view}>
          <ReviewList
            key={`${view} ${reading}`}
            view={view}
            session={session}
            onStale={() => setReading((n) => n + 1)}
          />
        </TabPanel>
      </Panel>
    </div>
  );
}
