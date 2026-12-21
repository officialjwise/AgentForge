"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Badge } from "@agentforge/ui/react";
import { search, type PreviewState } from "@/preview/runtime";

/**
 * Console search over what the selected persona may see: pages, approvals, configuration keys,
 * staff, organizations, tickets and audit records (own records only where the matrix says "own").
 * Arrow keys move, Enter opens, Escape closes.
 */
export function CommandPalette({ open, onClose, state }: { open: boolean; onClose: () => void; state: PreviewState }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const hits = search(state, query);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const go = (href: string) => {
    setQuery("");
    setActive(0);
    onClose();
    router.push(href);
  };

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Search the console"
      onClose={() => {
        setQuery("");
        setActive(0);
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <input
        type="search"
        aria-label="Search pages, approvals, configuration, staff, organizations, tickets and audit records"
        placeholder="Search approvals, configuration keys, staff, audit…"
        role="combobox"
        aria-expanded={hits.length > 0}
        aria-controls={listId}
        aria-activedescendant={hits[active] ? `${listId}-${active}` : undefined}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, Math.max(hits.length - 1, 0)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && hits[active]) {
            e.preventDefault();
            go(hits[active].href);
          }
        }}
      />
      <ul id={listId} role="listbox" aria-label="Results">
        {query.trim() === "" ? (
          <li className="muted" style={{ padding: "0.75rem" }} role="presentation">
            Type to search. Results follow the selected persona&apos;s role boundaries.
          </li>
        ) : hits.length === 0 ? (
          <li className="muted" style={{ padding: "0.75rem" }} role="presentation">
            No results for “{query}” that this persona may see.
          </li>
        ) : (
          hits.map((h, i) => (
            <li key={`${h.kind}-${h.id}`} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
              <button type="button" className="menu-item" tabIndex={-1} onMouseEnter={() => setActive(i)} onClick={() => go(h.href)}>
                <Badge tone="neutral">{h.kind}</Badge>
                <span className="min-w-0">
                  <span className="block font-medium break-anywhere">{h.label}</span>
                  <span className="menu-sub break-anywhere">{h.detail}</span>
                </span>
              </button>
            </li>
          ))
        )}
      </ul>
    </dialog>
  );
}
