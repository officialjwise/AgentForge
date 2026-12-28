"use client";

import { useState } from "react";
import { Button } from "@agentforge/ui/react";
import type { Page } from "@/api/account";
import type { ApiResult } from "@/api/client";
import type { Problem } from "@/lib/problems";
import { LiveProblem, useRead } from "./settings/shared";

/**
 * A list the API gives in pages: the first page when the panel opens, more on request. A row already
 * shown is not repeated when a page shifted while reading. `more` is null when there is nothing left
 * to read and nothing failed.
 */
export function usePages<T>(
  read: (cursor: string | null) => Promise<ApiResult<Page<T>>>,
  keyOf: (row: T) => string,
) {
  const [first, reloadFirst] = useRead(() => read(null));
  const [added, setAdded] = useState<{ rows: T[]; cursor: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const rows = added ? added.rows : first.state === "done" ? first.data.data : [];
  const cursor = added ? added.cursor : first.state === "done" ? first.data.nextCursor : null;
  const showMore = async () => {
    if (!cursor) return;
    setLoading(true);
    setProblem(null);
    const result = await read(cursor);
    setLoading(false);
    if (result.ok) {
      const seen = new Set(rows.map(keyOf));
      setAdded({
        rows: [...rows, ...result.data.data.filter((r) => !seen.has(keyOf(r)))],
        cursor: result.data.nextCursor,
      });
    } else setProblem(result.problem);
  };
  const reload = () => {
    setAdded(null);
    setProblem(null);
    reloadFirst();
  };
  const more =
    problem || cursor ? (
      <>
        {problem ? <LiveProblem problem={problem} onRetry={() => void showMore()} /> : null}
        {cursor ? (
          <Button size="sm" variant="ghost" disabled={loading} onClick={() => void showMore()}>
            {loading ? "Loading…" : "Show more"}
          </Button>
        ) : null}
      </>
    ) : null;
  return { first, rows, more, reload };
}
