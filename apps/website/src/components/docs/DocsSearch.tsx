"use client";

import { ArrowRight, Search } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState } from "react";

interface Entry {
  slug: string;
  title: string;
  group: string;
  summary: string;
  terms: string;
}

/** Client-side search over a static index. No query leaves the browser. */
export function DocsSearch({ index }: { index: Entry[] }) {
  const [query, setQuery] = useState("");
  const inputId = useId();
  const statusId = useId();
  const results = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return index;
    return index.filter((e) => words.every((w) => e.terms.includes(w)));
  }, [index, query]);

  return (
    <div>
      <label htmlFor={inputId} className="sr-only">
        Search documentation
      </label>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-subtle"
        />
        <input
          id={inputId}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the documentation, for example: approvals, custody, docker"
          aria-describedby={statusId}
          autoComplete="off"
          className="h-12 w-full rounded-xl border border-line-strong bg-surface-1 pr-4 pl-11 text-[15px] text-fg placeholder:text-subtle focus-visible:border-accent"
        />
      </div>
      <p id={statusId} className="mt-3 text-[13px] text-subtle" aria-live="polite">
        {query
          ? `${results.length} ${results.length === 1 ? "page" : "pages"} match`
          : `${index.length} pages`}
      </p>
      <ul aria-label="Search results" className="mt-4 grid gap-3 sm:grid-cols-2">
        {results.map((e) => (
          <li key={e.slug}>
            <Link
              href={`/docs/${e.slug}`}
              className="group flex h-full flex-col rounded-xl border border-line bg-surface-1/50 p-5 transition-colors hover:border-line-strong hover:bg-surface-1"
            >
              <span className="font-mono text-[11px] tracking-wide text-subtle uppercase">
                {e.group}
              </span>
              <span className="mt-2 flex items-center gap-1.5 font-medium text-fg">
                {e.title}
                <ArrowRight
                  aria-hidden="true"
                  className="size-3.5 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100"
                />
              </span>
              <span className="mt-1 text-sm leading-relaxed text-muted">{e.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
      {results.length === 0 ? (
        <p className="mt-6 text-sm text-muted">
          No pages match. Try a broader term such as &ldquo;evidence&rdquo; or &ldquo;policy&rdquo;.
        </p>
      ) : null}
    </div>
  );
}
