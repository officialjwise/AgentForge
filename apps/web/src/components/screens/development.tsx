"use client";

import {
  CheckCircle2,
  ChevronDown,
  FileCode2,
  FlaskConical,
  GitPullRequest,
  KeyRound,
  RotateCcw,
  Server,
  XCircle,
} from "lucide-react";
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
  SegmentedControl,
  SelectField,
  Switch,
  TextAreaField,
} from "@agentforge/ui/react";
import { useOrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { Change, ChangedFile, ReviewComment, TestRun } from "@/preview/types";
import {
  ConfirmDialog,
  DetailList,
  FilterSelect,
  NoResults,
  NotInOrg,
  PageHeader,
  QueryTabs,
  ResultCount,
  SearchBox,
  Sim,
  Status,
  Time,
  Toolbar,
} from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { ListRow, Pager, usePaged } from "./shared";

/* Code changes ------------------------------------------------------------------------------ */

function changeStats(c: Change) {
  return c.files.reduce((acc, f) => ({ add: acc.add + f.additions, del: acc.del + f.deletions }), {
    add: 0,
    del: 0,
  });
}

export function Changes({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | Change["status"]>("all");
  const all = [...ctx.scoped.changes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows = all.filter(
    (c) =>
      (status === "all" || c.status === status) &&
      (!query || `${c.id} ${c.title} ${c.branch}`.toLowerCase().includes(query.toLowerCase())),
  );
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader
        title="Code changes"
        lede="Branches with proposed changes, from agents and people."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<GitPullRequest size={22} />} title="No code changes yet">
              When a task edits a repository, its change appears here for review.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <SearchBox
                label="Search changes"
                value={query}
                onChange={setQuery}
                placeholder="ID, title or branch"
              />
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "all", label: "All" },
                  { value: "open", label: "Open" },
                  { value: "draft", label: "Draft" },
                  { value: "merged", label: "Merged" },
                  { value: "closed", label: "Closed" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="changes" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setQuery("");
                  setStatus("all");
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((c) => {
                const s = changeStats(c);
                return (
                  <ListRow
                    key={c.id}
                    href={ctx.href(`changes/${c.id}`)}
                    title={
                      <>
                        <span className="af-mono subtle">{c.id.toUpperCase()}</span> {c.title}
                      </>
                    }
                    aside={<Status value={c.status} />}
                    meta={
                      <>
                        <span className="af-mono break-anywhere">
                          {c.branch} → {c.base}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{c.files.length} files</span>
                        <span className="diff-add">+{s.add}</span>
                        <span className="diff-del">−{s.del}</span>
                        <span aria-hidden="true">·</span>
                        <span>{c.author}</span>
                        <span aria-hidden="true">·</span>
                        <Time iso={c.createdAt} now={ctx.data.now} />
                      </>
                    }
                  />
                );
              })}
            </ul>
          )}
          <Pager {...paged} label="Changes" />
        </Panel>
      )}
    </div>
  );
}

function fileId(path: string) {
  return `diff-${path.replace(/[^a-z0-9]/gi, "-")}`;
}

function InlineComment({ c }: { c: ReviewComment }) {
  const ctx = useOrgContext();
  return (
    <div className="diff-comment" data-resolved={c.resolved || undefined}>
      <span className="diff-comment-head">
        <span className="message-author">{c.author}</span>
        <span className="text-xs subtle">
          <Time iso={c.at} now={ctx.data.now} />
        </span>
        {c.resolved ? <Badge tone="success">Resolved</Badge> : null}
      </span>
      <span className="diff-comment-body">{c.body}</span>
    </div>
  );
}

function FileDiff({
  file,
  open,
  onToggle,
  comments,
}: {
  file: ChangedFile;
  open: boolean;
  onToggle: () => void;
  comments: ReviewComment[];
}) {
  const id = fileId(file.path);
  const lines = new Set(
    file.hunks.flatMap((h) =>
      h.lines.map((l) => l.new).filter((n): n is number => typeof n === "number"),
    ),
  );
  const loose = comments.filter((c) => !c.line || !lines.has(c.line));
  return (
    <section className="diff-file" aria-labelledby={`${id}-h`} id={`${id}-file`}>
      <h2 id={`${id}-h`} className="diff-file-head">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="diff-toggle"
        >
          <ChevronDown size={16} aria-hidden="true" className="nav-chevron" />
          <span className="af-mono break-anywhere">{file.path}</span>
        </button>
        <span className="diff-file-meta">
          {comments.length ? (
            <span className="text-xs muted">
              {comments.length} comment{comments.length === 1 ? "" : "s"}
            </span>
          ) : null}
          <Badge
            tone={
              file.status === "added" ? "success" : file.status === "deleted" ? "danger" : "neutral"
            }
          >
            {file.status}
          </Badge>
          <span className="diff-add">+{file.additions}</span>
          <span className="diff-del">−{file.deletions}</span>
        </span>
      </h2>
      {open ? (
        <div
          id={id}
          className="diff-body"
          role="region"
          aria-label={`Diff of ${file.path}`}
          tabIndex={0}
        >
          {loose.length ? (
            <div className="diff-loose">
              {loose.map((c) => (
                <InlineComment key={c.id} c={c} />
              ))}
            </div>
          ) : null}
          {file.hunks.map((h, hi) => (
            <table key={hi} className="diff-table">
              <caption className="af-sr-only">{h.header}</caption>
              <thead>
                <tr>
                  <th colSpan={3} className="diff-hunk">
                    {h.header}
                  </th>
                </tr>
              </thead>
              <tbody>
                {h.lines.flatMap((l, li) => {
                  const row = (
                    <tr key={li} data-kind={l.kind}>
                      <td className="diff-num" aria-label={l.old ? `old line ${l.old}` : undefined}>
                        {l.old ?? ""}
                      </td>
                      <td className="diff-num" aria-label={l.new ? `new line ${l.new}` : undefined}>
                        {l.new ?? ""}
                      </td>
                      <td className="diff-code">
                        <span className="af-sr-only">
                          {l.kind === "add" ? "added: " : l.kind === "del" ? "removed: " : ""}
                        </span>
                        <span aria-hidden="true" className="diff-sign">
                          {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
                        </span>
                        {l.text}
                      </td>
                    </tr>
                  );
                  const here = l.new ? comments.filter((c) => c.line === l.new) : [];
                  return here.length
                    ? [
                        row,
                        <tr key={`${li}-c`} className="diff-comment-row">
                          <td colSpan={3}>
                            {here.map((c) => (
                              <InlineComment key={c.id} c={c} />
                            ))}
                          </td>
                        </tr>,
                      ]
                    : [row];
                })}
              </tbody>
            </table>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The diff of a change: every file collapsible, line numbers on both sides, an optional wrap, and
 * horizontal scrolling contained inside each file so the page never scrolls sideways. Review
 * comments that point at a line appear under that line.
 */
function DiffView({ files, comments = [] }: { files: ChangedFile[]; comments?: ReviewComment[] }) {
  const [wrap, setWrap] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(files.map((f, i) => [f.path, i < 3])),
  );
  if (files.length === 0)
    return (
      <Panel>
        <PanelBody>
          <p className="muted">This change has no file differences.</p>
        </PanelBody>
      </Panel>
    );
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  const allOpen = files.every((f) => open[f.path]);
  return (
    <section className="diff-view" aria-label="Changed files" data-wrap={wrap || undefined}>
      <div className="diff-toolbar">
        <span className="diff-summary">
          {files.length} file{files.length === 1 ? "" : "s"} changed{" "}
          <span className="diff-add">+{add}</span> <span className="diff-del">−{del}</span>
        </span>
        <span className="diff-toolbar-actions">
          <label className="check-row text-sm">
            <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />{" "}
            Wrap lines
          </label>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setOpen(Object.fromEntries(files.map((f) => [f.path, !allOpen])))}
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </Button>
        </span>
      </div>
      {files.map((f) => (
        <FileDiff
          key={f.path}
          file={f}
          open={!!open[f.path]}
          onToggle={() => setOpen((o) => ({ ...o, [f.path]: !o[f.path] }))}
          comments={comments.filter((c) => c.path === f.path)}
        />
      ))}
    </section>
  );
}

/** Test runs attached to a change: the latest result first, earlier attempts folded away. */
function ChecksPanel({ runIds }: { runIds: string[] }) {
  const ctx = useOrgContext();
  const runs = runIds
    .map((id) => ctx.scoped.testRuns.find((r) => r.id === id))
    .filter((r): r is TestRun => !!r)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const [latest, ...earlier] = runs;
  return (
    <Panel>
      <PanelHeader title="Checks" />
      {!latest ? (
        <PanelBody>
          <p className="muted text-sm">No test runs yet.</p>
        </PanelBody>
      ) : (
        <>
          <PanelBody>
            <div className="check-latest">
              <div className="meta-line" style={{ marginTop: 0 }}>
                <Status value={latest.status} />
                <span className="text-xs muted">
                  Latest · <Time iso={latest.startedAt} now={ctx.data.now} />
                </span>
              </div>
              <Link href={ctx.href(`tests/${latest.id}`)} className="check-latest-title">
                {latest.label}
              </Link>
              <RunCountsLine run={latest} />
            </div>
          </PanelBody>
          {earlier.length ? (
            <details className="check-earlier">
              <summary>Earlier attempts ({earlier.length})</summary>
              <ul className="row-list">
                {earlier.map((r) => (
                  <ListRow
                    key={r.id}
                    href={ctx.href(`tests/${r.id}`)}
                    title={r.label}
                    aside={<Status value={r.status} />}
                    meta={
                      <>
                        <RunCountsLine run={r} />
                        <span aria-hidden="true">·</span>
                        <Time iso={r.startedAt} now={ctx.data.now} />
                      </>
                    }
                  />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </Panel>
  );
}

function RunCountsLine({ run }: { run: TestRun }) {
  const c = runCounts(run);
  return (
    <span className="run-counts">
      <span>{c.passed} passed</span>
      {c.failed ? <span className="diff-del">{c.failed} failed</span> : null}
      {c.skipped ? <span>{c.skipped} skipped</span> : null}
      {run.simulated ? <Sim>Replayed</Sim> : null}
    </span>
  );
}

function AboutChange({ change }: { change: Change }) {
  const ctx = useOrgContext();
  const repo = ctx.scoped.repositories.find((r) => r.id === change.repoId);
  const task = ctx.scoped.tasks.find((t) => t.id === change.taskId);
  return (
    <Panel>
      <PanelHeader title="About this change" />
      <PanelBody>
        <DetailList
          items={[
            {
              term: "Branch",
              value: (
                <span className="af-mono break-anywhere">
                  {change.branch} → {change.base}
                </span>
              ),
            },
            { term: "Author", value: change.author },
            { term: "Opened", value: <Time iso={change.createdAt} now={ctx.data.now} /> },
            {
              term: "Repository",
              value: repo ? (
                <Link className="af-mono break-anywhere" href={ctx.href(`repositories/${repo.id}`)}>
                  {repo.fullName}
                </Link>
              ) : (
                "Unknown"
              ),
            },
            {
              term: "Task",
              value: task ? (
                <Link href={ctx.href(`tasks/${task.id}`)}>
                  {task.id.toUpperCase()} {task.title}
                </Link>
              ) : (
                "Opened by a person"
              ),
            },
          ]}
        />
      </PanelBody>
    </Panel>
  );
}

export function ChangeDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const change = ctx.scoped.changes.find((c) => c.id === params.change);
  if (!change) return <NotInOrg kind="Code change" back="changes" backLabel="All changes" />;
  const review = ctx.scoped.reviews.find((r) => r.id === change.reviewId);
  return (
    <div className="stack page-wide">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{change.id.toUpperCase()}</span> {change.title}
          </>
        }
        actions={
          review ? (
            <Link href={ctx.href(`reviews/${review.id}`)} className="af-btn" data-variant="primary">
              {review.status === "awaiting" ? "Review this change" : "Open review"}
            </Link>
          ) : null
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={change.status} />
        {review ? (
          <Status value={review.status} label={`Review: ${review.status.replace("_", " ")}`} />
        ) : null}
        <span className="af-mono break-anywhere">
          {change.branch} → {change.base}
        </span>
      </div>
      <div className="review-layout">
        <div className="review-main">
          <DiffView files={change.files} comments={review?.comments ?? []} />
        </div>
        <aside className="review-side" aria-label="Change details">
          <ChecksPanel runIds={change.testRunIds} />
          <AboutChange change={change} />
          <p className="text-sm muted">
            A change merges through the repository’s own rules: required reviews and checks for the
            exact head commit. An agent cannot approve its own work. Merging is not part of this
            preview.
          </p>
        </aside>
      </div>
    </div>
  );
}

/* Reviews ----------------------------------------------------------------------------------- */

export function Reviews({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [status, setStatus] = useState<"all" | "awaiting" | "approved" | "changes_requested">(
    "all",
  );
  const all = ctx.scoped.reviews;
  const rows = all.filter((r) => status === "all" || r.status === status);
  return (
    <div className="stack">
      <PageHeader
        title="Reviews"
        lede="Changes waiting for a person's decision, and past decisions."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<CheckCircle2 size={22} />} title="No reviews yet">
              A review opens when a change is ready.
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
                  { value: "all", label: "All" },
                  { value: "awaiting", label: "Awaiting review" },
                  { value: "changes_requested", label: "Changes requested" },
                  { value: "approved", label: "Approved" },
                ]}
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="reviews" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults onClear={() => setStatus("all")} />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {rows.map((r) => {
                const change = ctx.scoped.changes.find((c) => c.id === r.changeId);
                const open = r.comments.filter((c) => !c.resolved).length;
                return (
                  <ListRow
                    key={r.id}
                    href={ctx.href(`reviews/${r.id}`)}
                    title={
                      <>
                        <span className="af-mono subtle">{r.id.toUpperCase()}</span>{" "}
                        {change?.title ?? r.changeId}
                      </>
                    }
                    aside={<Status value={r.status} />}
                    meta={
                      <>
                        <span>
                          reviewers {r.reviewers.map((id) => ctx.userName(id)).join(", ")}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{open} open comments</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          requested <Time iso={r.requestedAt} now={ctx.data.now} />
                        </span>
                      </>
                    }
                  />
                );
              })}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

export function ReviewDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const review = ctx.scoped.reviews.find((r) => r.id === params.review);
  const [decision, setDecision] = useState<"approved" | "changes_requested">("approved");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | undefined>();
  const [confirm, setConfirm] = useState(false);
  const [comment, setComment] = useState("");
  const [commentFile, setCommentFile] = useState("");
  const [commentError, setCommentError] = useState<string | undefined>();
  if (!review) return <NotInOrg kind="Review" back="reviews" backLabel="All reviews" />;
  const change = ctx.scoped.changes.find((c) => c.id === review.changeId);
  const canDecide = ctx.can("reviews.decide");
  const latestRun = change?.testRunIds
    .map((id) => ctx.scoped.testRuns.find((r) => r.id === id))
    .filter((r): r is TestRun => !!r)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const failing = latestRun?.status === "failed";
  const openComments = review.comments.filter((c) => !c.resolved).length;

  function submitDecision(e: FormEvent) {
    e.preventDefault();
    if (decision === "changes_requested" && note.trim().length < 5) {
      setNoteError("Say what needs to change (at least 5 characters).");
      document.getElementById("review-note")?.focus();
      return;
    }
    setNoteError(undefined);
    setConfirm(true);
  }
  function submitComment(e: FormEvent) {
    e.preventDefault();
    if (!comment.trim()) {
      setCommentError("Write a comment first.");
      document.getElementById("review-comment")?.focus();
      return;
    }
    store.addReviewComment(review!.id, comment.trim(), commentFile || undefined);
    setComment("");
    setCommentError(undefined);
  }

  return (
    <div className="stack page-wide">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{review.id.toUpperCase()}</span>{" "}
            {change?.title ?? review.changeId}
          </>
        }
        actions={
          change ? (
            <Link
              href={ctx.href(`changes/${change.id}`)}
              className="af-btn"
              data-variant="secondary"
            >
              <FileCode2 size={16} aria-hidden="true" /> Open change
            </Link>
          ) : null
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={review.status} />
        <span>Reviewers {review.reviewers.map((id) => ctx.userName(id)).join(", ")}</span>
        <span>
          Requested <Time iso={review.requestedAt} now={ctx.data.now} />
        </span>
        <span>
          {openComments} open comment{openComments === 1 ? "" : "s"}
        </span>
      </div>
      <div className="review-layout">
        <div className="review-main">
          {change ? (
            <DiffView files={change.files} comments={review.comments} />
          ) : (
            <Alert tone="warning" title="Change not found">
              The change for this review is no longer available.
            </Alert>
          )}
        </div>
        <aside className="review-side" aria-label="Review details">
          {canDecide ? (
            <form onSubmit={submitDecision} noValidate>
              <Panel>
                <PanelHeader
                  title="Your decision"
                  description="Recorded in this preview only. Nothing merges."
                />
                <PanelBody>
                  <div className="stack" style={{ gap: "0.875rem" }}>
                    {failing ? (
                      <Alert tone="warning" title="The latest test run failed">
                        Approving does not override required checks; the change still cannot merge
                        until they pass.
                      </Alert>
                    ) : null}
                    <SegmentedControl
                      name="decision"
                      legend="Decision"
                      value={decision}
                      onChange={setDecision}
                      options={[
                        { value: "approved", label: "Approve" },
                        { value: "changes_requested", label: "Request changes" },
                      ]}
                    />
                    <TextAreaField
                      id="review-note"
                      label={
                        decision === "changes_requested"
                          ? "What needs to change"
                          : "Note (optional)"
                      }
                      rows={3}
                      value={note}
                      error={noteError}
                      onChange={(e) => {
                        setNote(e.target.value);
                        if (noteError) setNoteError(undefined);
                      }}
                    />
                    <div>
                      <Button type="submit" variant="primary">
                        Submit decision
                      </Button>
                    </div>
                  </div>
                </PanelBody>
              </Panel>
            </form>
          ) : (
            <Alert tone="info" title="Read-only">
              Your role can read reviews but not decide them.
            </Alert>
          )}
          {change ? <ChecksPanel runIds={change.testRunIds} /> : null}
          <Panel>
            <PanelHeader
              title="Comments"
              description={`${openComments} open, ${review.comments.length - openComments} resolved`}
            />
            {review.comments.length === 0 ? (
              <PanelBody>
                <p className="muted text-sm">No comments yet.</p>
              </PanelBody>
            ) : (
              <ul className="row-list">
                {review.comments.map((c) => (
                  <li key={c.id} className="comment" data-resolved={c.resolved || undefined}>
                    <div className="message-head">
                      <span className="message-author">{c.author}</span>
                      {c.path ? (
                        <a
                          className="af-mono text-xs break-anywhere"
                          href={`#${fileId(c.path)}-file`}
                        >
                          {c.path}
                          {c.line ? `:${c.line}` : ""}
                        </a>
                      ) : null}
                      <span className="text-xs subtle">
                        <Time iso={c.at} now={ctx.data.now} />
                      </span>
                      {c.resolved ? <Badge tone="success">Resolved</Badge> : null}
                    </div>
                    <p className="message-body">{c.body}</p>
                    {canDecide ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => store.toggleCommentResolved(review.id, c.id)}
                      >
                        {c.resolved ? "Reopen" : "Resolve"}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canDecide ? (
              <form onSubmit={submitComment} noValidate className="panel-form">
                <SelectField
                  id="review-comment-file"
                  label="File (optional)"
                  value={commentFile}
                  onChange={(e) => setCommentFile(e.target.value)}
                >
                  <option value="">General comment</option>
                  {change?.files.map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.path}
                    </option>
                  ))}
                </SelectField>
                <TextAreaField
                  id="review-comment"
                  label="Comment"
                  rows={3}
                  value={comment}
                  error={commentError}
                  onChange={(e) => {
                    setComment(e.target.value);
                    if (commentError) setCommentError(undefined);
                  }}
                />
                <div>
                  <Button type="submit" variant="secondary">
                    Add comment
                  </Button>
                </div>
              </form>
            ) : null}
          </Panel>
          {change ? <AboutChange change={change} /> : null}
          <Panel>
            <PanelHeader title="Decision history" />
            {review.decisions.length === 0 ? (
              <PanelBody>
                <p className="muted text-sm">No decisions yet.</p>
              </PanelBody>
            ) : (
              <ul className="row-list">
                {review.decisions.map((d, i) => (
                  <li key={i} className="list-row">
                    <div className="min-w-0">
                      <div className="meta-line" style={{ marginTop: 0 }}>
                        <Status value={d.decision} />
                        <span>{d.by}</span>
                        <Time iso={d.at} now={ctx.data.now} />
                        {d.simulated ? <Sim /> : null}
                      </div>
                      {d.note ? (
                        <p className="text-sm" style={{ margin: "0.25rem 0 0" }}>
                          {d.note}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </aside>
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={decision === "approved" ? "Approve this change?" : "Request changes?"}
        confirmLabel="Submit (simulated)"
        onConfirm={() => {
          store.decideReview(review.id, decision, note.trim());
          setNote("");
        }}
      >
        <p>
          {decision === "approved"
            ? "Your approval is bound to the current head of the branch. A new commit would need review again."
            : "The author sees your note and the review returns to them."}
        </p>
      </ConfirmDialog>
    </div>
  );
}

/* Tests ------------------------------------------------------------------------------------- */

function runCounts(run: TestRun) {
  const cases = run.suites.flatMap((s) => s.cases);
  return {
    passed: cases.filter((c) => c.status === "passed").length,
    failed: cases.filter((c) => c.status === "failed").length,
    skipped: cases.filter((c) => c.status === "skipped").length,
    total: cases.length,
  };
}

export function Tests({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [status, setStatus] = useState<"all" | "passed" | "failed">("all");
  const [project, setProject] = useState("all");
  const all = [...ctx.scoped.testRuns].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const rows = all.filter(
    (r) =>
      (status === "all" || r.status === status) && (project === "all" || r.projectId === project),
  );
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader
        title="Tests"
        lede="Test runs reported by the test runner, with real counts from its reports."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<FlaskConical size={22} />} title="No test runs yet">
              Runs appear when a task or a person runs a project’s tests.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            <Toolbar>
              <FilterSelect
                label="Result"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "all", label: "All results" },
                  { value: "failed", label: "Failed" },
                  { value: "passed", label: "Passed" },
                ]}
              />
              <FilterSelect
                label="Project"
                value={project}
                onChange={setProject}
                options={[
                  { value: "all", label: "All projects" },
                  ...ctx.scoped.projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </Toolbar>
            <ResultCount shown={rows.length} total={all.length} noun="runs" />
          </PanelBody>
          {rows.length === 0 ? (
            <PanelBody>
              <NoResults
                onClear={() => {
                  setStatus("all");
                  setProject("all");
                }}
              />
            </PanelBody>
          ) : (
            <ul className="row-list">
              {paged.rows.map((r) => {
                const c = runCounts(r);
                return (
                  <ListRow
                    key={r.id}
                    href={ctx.href(`tests/${r.id}`)}
                    title={
                      <>
                        <span className="af-mono subtle">{r.id.toUpperCase()}</span> {r.label}
                      </>
                    }
                    aside={<Status value={r.status} />}
                    meta={
                      <>
                        <span>{c.passed} passed</span>
                        {c.failed ? <span className="diff-del">{c.failed} failed</span> : null}
                        {c.skipped ? <span>{c.skipped} skipped</span> : null}
                        <span aria-hidden="true">·</span>
                        <span>{r.trigger}</span>
                        <span aria-hidden="true">·</span>
                        <Time iso={r.startedAt} now={ctx.data.now} />
                        {r.simulated ? <Sim>Replayed sample</Sim> : null}
                      </>
                    }
                  />
                );
              })}
            </ul>
          )}
          <Pager {...paged} label="Test runs" />
        </Panel>
      )}
    </div>
  );
}

export function TestRunDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const search = useSearchParams();
  const run = ctx.scoped.testRuns.find((r) => r.id === params.run);
  if (!run) return <NotInOrg kind="Test run" back="tests" backLabel="All test runs" />;
  const c = runCounts(run);
  const filter = search.get("tab") ?? "all";
  const task = ctx.scoped.tasks.find((t) => t.id === run.taskId);
  return (
    <div className="stack">
      <PageHeader
        title={
          <>
            <span className="af-mono subtle">{run.id.toUpperCase()}</span> {run.label}
          </>
        }
        actions={
          ctx.can("tests.rerun") ? (
            <Button
              variant="secondary"
              onClick={() => {
                const id = store.rerunTests(run.id);
                if (id) router.push(ctx.href(`tests/${id}`));
              }}
            >
              <RotateCcw size={16} aria-hidden="true" /> Rerun (replay)
            </Button>
          ) : null
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={run.status} />
        <span>
          {c.passed} passed · {c.failed} failed · {c.skipped} skipped of {c.total}
        </span>
        <span>{(run.durationMs / 1000).toFixed(1)} s</span>
        <span>{run.trigger}</span>
        {task ? (
          <Link href={ctx.href(`tasks/${task.id}`)}>Task {task.id.toUpperCase()}</Link>
        ) : null}
        {run.changeId ? (
          <Link href={ctx.href(`changes/${run.changeId}`)}>
            Change {run.changeId.toUpperCase()}
          </Link>
        ) : null}
      </div>
      {run.simulated ? (
        <Alert tone="info" title="Replayed sample result">
          This rerun copies the recorded results. No test executed.
        </Alert>
      ) : null}
      <QueryTabs
        label="Test cases"
        current={filter}
        tabs={[
          { id: "all", label: "All", count: c.total },
          { id: "failed", label: "Failed", count: c.failed },
          { id: "skipped", label: "Skipped", count: c.skipped },
        ]}
      />
      {run.suites.map((s) => {
        const cases = s.cases.filter((x) => filter === "all" || x.status === filter);
        if (cases.length === 0) return null;
        return (
          <Panel key={s.name}>
            <PanelHeader
              title={<span className="af-mono">{s.name}</span>}
              description={s.framework}
              headingLevel={2}
            />
            <ul className="row-list">
              {cases.map((tc) => (
                <li key={tc.name} className="list-row test-case" data-status={tc.status}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {tc.status === "failed" ? (
                        <XCircle size={16} aria-hidden="true" className="tone-danger" />
                      ) : tc.status === "passed" ? (
                        <CheckCircle2 size={16} aria-hidden="true" className="tone-success" />
                      ) : (
                        <span aria-hidden="true" className="subtle">
                          –
                        </span>
                      )}
                      <span className="break-anywhere">{tc.name}</span>
                      <span className="af-sr-only">{tc.status}</span>
                    </div>
                    {tc.failure ? (
                      <div className="failure">
                        <p className="failure-message">{tc.failure.message}</p>
                        <pre className="failure-detail">{tc.failure.detail}</pre>
                      </div>
                    ) : null}
                  </div>
                  <span className="list-aside text-xs subtle">{tc.durationMs} ms</span>
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
      {run.suites.every((s) => s.cases.every((x) => filter !== "all" && x.status !== filter)) ? (
        <Panel>
          <PanelBody>
            <p className="muted">No {filter} cases in this run.</p>
          </PanelBody>
        </Panel>
      ) : null}
    </div>
  );
}

/* Environments ------------------------------------------------------------------------------ */

export function Environments({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const all = ctx.scoped.environments;
  return (
    <div className="stack">
      <PageHeader
        title="Environments"
        lede="Where each project runs, and what is deployed there now."
        entry={entryById(entryId)}
      />
      {all.length === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={<Server size={22} />} title="No environments yet">
              Environments are defined when a project is first deployed.
            </EmptyState>
          </PanelBody>
        </Panel>
      ) : (
        <Panel>
          <ul className="row-list">
            {all.map((e) => {
              const dep = ctx.scoped.deployments.find((d) => d.id === e.currentDeploymentId);
              return (
                <ListRow
                  key={e.id}
                  href={ctx.href(`environments/${e.id}`)}
                  title={e.name}
                  aside={<Status value={e.status} />}
                  meta={
                    <>
                      <span className="break-anywhere">
                        {ctx.scoped.projects.find((p) => p.id === e.projectId)?.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{e.tier}</span>
                      <span aria-hidden="true">·</span>
                      <span>{e.region}</span>
                      <span aria-hidden="true">·</span>
                      <span>{dep ? `running ${dep.version}` : "nothing deployed"}</span>
                      {e.protected ? <Badge tone="warning">Protected</Badge> : null}
                    </>
                  }
                />
              );
            })}
          </ul>
        </Panel>
      )}
    </div>
  );
}

export function EnvironmentDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const env = ctx.scoped.environments.find((e) => e.id === params.env);
  const [confirm, setConfirm] = useState(false);
  if (!env) return <NotInOrg kind="Environment" back="environments" backLabel="All environments" />;
  const current = ctx.scoped.deployments.find((d) => d.id === env.currentDeploymentId);
  const history = ctx.scoped.deployments.filter((d) => d.environmentId === env.id);
  const manage = ctx.can("environments.manage");
  return (
    <div className="stack">
      <PageHeader
        title={env.name}
        lede={
          <span className="break-anywhere">
            {ctx.scoped.projects.find((p) => p.id === env.projectId)?.name} · {env.tier} ·{" "}
            {env.region}
          </span>
        }
        actions={
          <>
            <Link href={ctx.href(`logs?env=${env.id}`)} className="af-btn" data-variant="secondary">
              Logs
            </Link>
            <Link
              href={ctx.href(`monitoring?env=${env.id}`)}
              className="af-btn"
              data-variant="secondary"
            >
              Monitoring
            </Link>
          </>
        }
      />
      <div className="meta-line" style={{ marginTop: "-0.5rem" }}>
        <Status value={env.status} />
        {env.protected ? <Badge tone="warning">Protected: deployments need approval</Badge> : null}
        <span className="af-mono break-anywhere">{env.url}</span>
      </div>
      {env.status === "degraded" ? (
        <Alert tone="warning" title="Degraded">
          Health checks report errors above the threshold. See monitoring for details.
        </Alert>
      ) : null}
      {env.status === "unknown" ? (
        <Alert tone="info" title="Health unknown">
          No health report has arrived recently, so the state cannot be shown. This is not the same
          as healthy.
        </Alert>
      ) : null}
      <div className="split">
        <div className="stack">
          <Panel>
            <PanelHeader title="Current deployment" />
            <PanelBody>
              {current ? (
                <DetailList
                  items={[
                    {
                      term: "Version",
                      value: (
                        <Link href={ctx.href(`deployments/${current.id}`)}>{current.version}</Link>
                      ),
                    },
                    {
                      term: "Commit",
                      value: <span className="af-mono">{current.commit.slice(0, 7)}</span>,
                    },
                    { term: "Status", value: <Status value={current.status} /> },
                    {
                      term: "Deployed",
                      value: (
                        <Time iso={current.finishedAt ?? current.startedAt} now={ctx.data.now} />
                      ),
                    },
                  ]}
                />
              ) : (
                <p className="muted">Nothing is deployed here yet.</p>
              )}
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader
              title="Variables"
              description="Secret values are never sent to the browser; only whether one is set."
            />
            {env.variables.length === 0 ? (
              <PanelBody>
                <p className="muted">No variables.</p>
              </PanelBody>
            ) : (
              <ul className="row-list">
                {env.variables.map((v) => (
                  <li key={v.key} className="list-row">
                    <div className="min-w-0">
                      <span className="af-mono break-anywhere">{v.key}</span>
                      <div className="meta-line">
                        <span>{v.source}</span>
                      </div>
                    </div>
                    <span className="list-aside">
                      {v.secret ? (
                        <span className="flex items-center gap-1 text-sm muted">
                          <KeyRound size={14} aria-hidden="true" /> Set · value hidden
                        </span>
                      ) : (
                        <span className="af-mono text-sm break-anywhere">{v.value}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div className="stack">
          <Panel>
            <PanelHeader title="Automatic deployment" />
            <PanelBody>
              <div className="setting-row">
                <div className="min-w-0">
                  <p id={`auto-${env.id}-label`} className="font-medium" style={{ margin: 0 }}>
                    Deploy approved changes automatically
                  </p>
                  <p
                    id={`auto-${env.id}-hint`}
                    className="text-sm muted"
                    style={{ margin: "0.25rem 0 0" }}
                  >
                    {env.protected
                      ? "Protected environments still wait for an approval."
                      : "Each approved change on the default branch deploys here."}
                  </p>
                </div>
                <Switch
                  checked={env.autoDeploy}
                  label="Deploy approved changes automatically"
                  describedBy={`auto-${env.id}-hint`}
                  disabled={!manage}
                  onCheckedChange={() => setConfirm(true)}
                />
              </div>
              {!manage ? (
                <p className="text-xs subtle" style={{ marginTop: "0.5rem" }}>
                  Owners and admins can change this.
                </p>
              ) : null}
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader
              title="Deployment history"
              actions={
                <Link className="text-sm" href={ctx.href("deployments")}>
                  All deployments
                </Link>
              }
            />
            {history.length ? (
              <ul className="row-list">
                {history.map((d) => (
                  <ListRow
                    key={d.id}
                    href={ctx.href(`deployments/${d.id}`)}
                    title={d.version}
                    aside={<Status value={d.status} />}
                    meta={<Time iso={d.startedAt} now={ctx.data.now} />}
                  />
                ))}
              </ul>
            ) : (
              <PanelBody>
                <p className="muted">No deployments yet.</p>
              </PanelBody>
            )}
          </Panel>
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={env.autoDeploy ? "Pause automatic deployment?" : "Resume automatic deployment?"}
        confirmLabel={env.autoDeploy ? "Pause (simulated)" : "Resume (simulated)"}
        onConfirm={() => store.setAutoDeploy(env.id, !env.autoDeploy)}
      >
        <p>
          {env.autoDeploy
            ? "Approved changes stop deploying here until you resume. Manual deployments still work."
            : "The next approved change deploys here."}
        </p>
      </ConfirmDialog>
    </div>
  );
}
