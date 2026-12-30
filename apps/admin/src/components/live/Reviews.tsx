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
  onReview,
}: {
  review: Review;
  /** The person who is signed in did it. */
  own: boolean;
  /** The review of this one is on its way. */
  sending: boolean;
  /** Another review is on its way, so none can start here. */
  waiting: boolean;
  onReview: () => void;
}) {
  const result = r.result ? resultWords(r.result) : null;
  return (
    <li>
      <div className="row-link row-wrap">
        <div className="row-main">
          <p className="row-title">{actionWords(r.action)}</p>
          <p className="row-sub">{target(r)}</p>
          {r.tenant_id ? <p className="row-sub">Organization {r.tenant_id}</p> : null}
          <p className="row-sub">
            {r.actor ? `${personName(r.actor)}, ` : ""}
            {formatUtc(r.created_at)}
          </p>
          <p className="row-sub">Audit entry {r.audit_id}</p>
          {/* On its own line: inside a sentence only its colour would show that it is a link. */}
          {r.approval_id ? (
            <p className="row-sub">
              <Link href={`/approvals/${r.approval_id}`} prefetch={false}>
                See the request
              </Link>
            </p>
          ) : null}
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
        <span className="chip-list live-actions">
          <Badge>{kindWords(r.kind)}</Badge>
          {result ? <Badge tone={result.tone}>{result.label}</Badge> : null}
          {r.can_complete ? (
            <Button size="sm" pending={sending} disabled={waiting} onClick={onReview}>
              Review{" "}
              <span className="af-sr-only">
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
  me,
  answers,
  running,
  onReview,
}: {
  view: ReviewView;
  /** The staff ID of the person who is signed in. */
  me: string;
  /** What the API answered to the reviews of this page. */
  answers: Record<string, Review>;
  /** The ID of the review that is on its way. */
  running: string | null;
  onReview: (review: Review) => void;
}) {
  const { rows, busy, problem, more, again } = usePages((cursor) => listReviews(view, cursor));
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
  return (
    <>
      <ul className="row-list">
        {rows.map((r) => (
          <Row
            key={r.id}
            review={answers[r.id] ?? r}
            own={r.actor?.staff_id === me}
            sending={running === r.id}
            waiting={running !== null && running !== r.id}
            onReview={() => onReview(r)}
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

/**
 * What was done at once or by one person alone, for somebody else to look at afterwards.
 *
 * The dialog and what is on its way belong to the page, not to one view: somebody can close the
 * dialog and change the view before the answer arrives.
 */
export function Reviews({ session }: { session: StaffSession }) {
  const router = useRouter();
  const wanted = useSearchParams().get("view");
  const view = REVIEW_VIEWS.find((v) => v === wanted) ?? "open";
  const [reading, setReading] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Review>>({});
  const [answer, setAnswer] = useState<Review | null>(null);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [running, setRunning] = useState(false);
  const { fresh_until: fresh, window_seconds } = session.step_up;
  const show = (open: boolean) => setOpening((now) => now && { ...now, open });
  // Every review that is recorded belongs under Reviewed, so that list is read again when it is open.
  // The list of what waits is not: it shows the answer in the row.
  const recorded = view === "completed" ? Object.keys(answers).length : 0;
  function start(review: Review) {
    setAnswer(null);
    setOpening({
      count: (opening?.count ?? 0) + 1,
      review,
      confirmFirst: !fresh || Date.parse(fresh) <= Date.now(),
      open: true,
    });
  }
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
      {/* Before the answer: a dialog has to be closed before anything outside it can take the focus. */}
      {opening ? (
        <ReviewDialog
          key={opening.count}
          review={opening.review}
          confirmFirst={opening.confirmFirst}
          minutes={Math.floor(window_seconds / 60)}
          open={opening.open}
          busy={running}
          onClose={(stale) => {
            show(false);
            // Things may not be as the list shows them, so it is read from the start.
            if (stale) setReading((n) => n + 1);
          }}
          onSend={() => setRunning(true)}
          onDone={(next) => {
            setRunning(false);
            setAnswers((before) => ({ ...before, [opening.review.id]: next }));
            setAnswer(next);
            show(false);
          }}
          onProblem={() => {
            setRunning(false);
            show(true);
          }}
        />
      ) : null}
      {running ? <p role="status">Your review is on its way…</p> : null}
      {answer ? <Answered key={answer.id} {...reviewed(answer)} /> : null}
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
            key={`${view} ${reading} ${recorded}`}
            view={view}
            me={session.staff.id}
            answers={answers}
            running={running && opening ? opening.review.id : null}
            onReview={start}
          />
        </TabPanel>
      </Panel>
    </div>
  );
}
