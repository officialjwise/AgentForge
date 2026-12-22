"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button } from "@agentforge/ui/react";
import { MODEL_PROFILES } from "@/data/preview";
import { useOverrides } from "@/lib/prefs";
import { useOrgContext } from "@/preview/context";
import type { Task } from "@/preview/types";
import { Status, Time } from "@/components/workspace/ui";

export function modelLabel(id: string): string {
  return MODEL_PROFILES.find((m) => m.id === id)?.label ?? id;
}

/** Rows per page: personal override, else the organization layer, else the default (design section 2). */
export function usePageSize(): number {
  const overrides = useOverrides();
  const ctx = useOrgContext();
  const org = ctx.org ? ctx.data.orgSettings[ctx.org.id]?.["tables.defaultPageSize"] : null;
  return overrides["tables.defaultPageSize"] ?? (typeof org === "number" ? org : 10);
}

export function usePaged<T>(rows: readonly T[]) {
  const size = usePageSize();
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  return {
    rows: rows.slice(current * size, current * size + size),
    page: current,
    pages,
    setPage,
    size,
  };
}

export function Pager({
  page,
  pages,
  setPage,
  label,
}: {
  page: number;
  pages: number;
  setPage: (p: number) => void;
  label: string;
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={`${label} pages`} className="pager">
      <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
        Previous
      </Button>
      <span className="text-sm muted" aria-live="polite">
        Page {page + 1} of {pages}
      </span>
      <Button
        size="sm"
        variant="secondary"
        disabled={page >= pages - 1}
        onClick={() => setPage(page + 1)}
      >
        Next
      </Button>
    </nav>
  );
}

/** One row of a list: a primary link and wrapping metadata, so nothing truncates mid-word on a phone. */
export function ListRow({
  href,
  title,
  meta,
  aside,
  children,
}: {
  href: string;
  title: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="list-row">
      <div className="min-w-0">
        <Link href={href} className="list-title">
          {title}
        </Link>
        {children ? <div className="list-body">{children}</div> : null}
        {meta ? <div className="meta-line">{meta}</div> : null}
      </div>
      {aside ? <div className="list-aside">{aside}</div> : null}
    </li>
  );
}

export function TaskRow({ task }: { task: Task }) {
  const ctx = useOrgContext();
  const project =
    ctx.scoped.projects.find((p) => p.id === task.projectId) ??
    ctx.data.projects.find((p) => p.id === task.projectId);
  return (
    <ListRow
      href={ctx.href(`tasks/${task.id}`)}
      title={
        <>
          <span className="af-mono subtle">{task.id.toUpperCase()}</span> {task.title}
        </>
      }
      aside={<Status value={task.status} />}
      meta={
        <>
          <span className="break-anywhere">{project?.name ?? "Unknown project"}</span>
          <span aria-hidden="true">·</span>
          <span>
            {ctx.data.agents.find((a) => a.id === task.agentId)?.name ?? task.agentId} agent
          </span>
          <span aria-hidden="true">·</span>
          <span>
            updated <Time iso={task.updatedAt} now={ctx.data.now} />
          </span>
          {task.createdInPreview ? <span className="sim-tag">Created in preview</span> : null}
        </>
      }
    />
  );
}

/** "1 task", "3 tasks". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export const TASK_ACTIVE = new Set(["queued", "planning", "running", "verifying"]);
