"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Alert, Button } from "@agentforge/ui/react";
import type { Result } from "@/api/client";
import type { Problem } from "@/api/problem";
import { sessionLost } from "@/api/session";

/** What the pages of the integrated console share for reading. Nothing is cached or repeated. */

export type Loaded<T> =
  { state: "loading" } | { state: "done"; data: T } | { state: "failed"; problem: Problem };

/**
 * Runs one read when the page opens, and again only when somebody asks for it. A page that shows
 * something else needs another `key`.
 */
export function useRead<T>(read: () => Promise<Result<T>>): [Loaded<T>, () => void] {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [reader] = useState(() => read);
  useEffect(() => {
    let live = true;
    void reader().then((result) => {
      if (!live) return;
      if (result.ok) setLoaded({ state: "done", data: result.data });
      else if (!sessionLost(result.problem))
        setLoaded({ state: "failed", problem: result.problem });
    });
    return () => {
      live = false;
    };
  }, [reader, attempt]);
  const again = () => {
    setLoaded({ state: "loading" });
    setAttempt((n) => n + 1);
  };
  return [loaded, again];
}

interface Page<T> {
  data: T[];
  page: { next_cursor: string | null };
}

/** A list that the API gives in parts. The next part is read only when somebody asks for it. */
export function usePages<T>(read: (cursor?: string) => Promise<Result<Page<T>>>) {
  const [rows, setRows] = useState<T[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [reader] = useState(() => read);
  // The part being read. A new object starts a new read, also of the same part.
  const [part, setPart] = useState<{ cursor?: string }>({});
  useEffect(() => {
    let live = true;
    void reader(part.cursor).then((result) => {
      if (!live) return;
      if (result.ok) {
        setRows((before) => [...before, ...result.data.data]);
        setNext(result.data.page.next_cursor);
      } else if (sessionLost(result.problem)) return;
      else setProblem(result.problem);
      setBusy(false);
    });
    return () => {
      live = false;
    };
  }, [reader, part]);
  const start = (cursor?: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setPart(cursor === undefined ? {} : { cursor });
  };
  return {
    rows,
    busy,
    problem,
    more: next === null ? null : () => start(next),
    again: () => start(part.cursor),
  };
}

export function Loading({ what }: { what: string }) {
  return (
    <p className="muted live-pad" role="status">
      Loading {what}…
    </p>
  );
}

function readProblem(problem: Problem, what: string): { title: string; body: string } {
  if (problem.status === 403)
    return { title: `You may not read ${what}`, body: "The administration API refused it." };
  if (problem.status === 429)
    return {
      title: "Too many requests",
      body: `The administration API asks you to wait${
        problem.retryAfter ? ` ${problem.retryAfter} seconds` : ""
      } before you read ${what} again.`,
    };
  return {
    title: `The console cannot read ${what} now`,
    body:
      problem.status === 0 || problem.status >= 500
        ? "The administration API did not answer. This does not mean that there is nothing."
        : "The administration API answered, but the console cannot use the answer.",
  };
}

/** The reference of a refusal, for somebody to quote. */
export function Reference({ problem }: { problem: Problem }) {
  return problem.reference ? (
    <p className="live-reference">
      Reference: <span className="mono break-anywhere">{problem.reference}</span>
    </p>
  ) : null;
}

/** A read that failed. Never an empty list in its place, and never repeated by itself. */
export function ReadProblem({
  problem,
  what,
  onAgain,
}: {
  problem: Problem;
  /** In the middle of a sentence: "the requests". */
  what: string;
  onAgain: () => void;
}) {
  const { title, body } = readProblem(problem, what);
  return (
    <div className="live-pad">
      <Alert
        tone="warning"
        title={title}
        actions={
          problem.status === 403 ? undefined : (
            <Button size="sm" onClick={onAgain}>
              Try again
            </Button>
          )
        }
      >
        <p>{body}</p>
        <Reference problem={problem} />
      </Alert>
    </div>
  );
}

export function PageTitle({
  title,
  above,
  lede,
  children,
}: {
  title: string;
  above?: ReactNode;
  lede?: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        {above ? <div className="page-eyebrow">{above}</div> : null}
        <div className="page-title-row">
          <h1 className="page-title">{title}</h1>
          {children}
        </div>
        {lede ? <p className="page-lede">{lede}</p> : null}
      </div>
    </header>
  );
}
