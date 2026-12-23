"use client";

import { ArrowRight, CornerDownLeft, Moon, Search, Settings, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { setPref, usePrefs } from "@/lib/prefs";
import { search, searchIndex, type PreviewState, type SearchHit } from "@/preview/runtime";

interface Command {
  id: string;
  kind: string;
  label: string;
  detail?: string;
  run: () => void;
}

/**
 * Console search and commands over what the selected persona may see: pages, approvals,
 * configuration keys, staff, organizations, tickets, incidents, security events, releases and
 * audit records (own records only where the matrix says "own"). Arrow keys move, Enter opens,
 * Escape closes.
 */
export function CommandPalette({
  open,
  onClose,
  state,
  onOpenSettings,
}: {
  open: boolean;
  onClose: () => void;
  state: PreviewState;
  onOpenSettings: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const prefs = usePrefs();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const reset = () => {
    setQuery("");
    setActive(0);
  };
  const go = (href: string) => {
    reset();
    onClose();
    router.push(href);
  };
  const toCommand = (h: SearchHit): Command => ({
    id: `${h.kind}-${h.id}`,
    kind: h.kind,
    label: h.label,
    detail: h.detail,
    run: () => go(h.href),
  });

  const q = query.trim();
  const actionsList: Command[] = [
    {
      id: "cmd-settings",
      kind: "Action",
      label: "Open personal settings",
      run: () => {
        reset();
        onClose();
        onOpenSettings();
      },
    },
    {
      id: "cmd-theme",
      kind: "Action",
      label: prefs["ui.theme"] === "light" ? "Switch to dark theme" : "Switch to light theme",
      run: () => {
        setPref("ui.theme", prefs["ui.theme"] === "light" ? "dark" : "light");
        reset();
        onClose();
      },
    },
  ];
  const items: Command[] = q
    ? [
        ...search(state, q).map(toCommand),
        ...actionsList.filter((a) => a.label.toLowerCase().includes(q.toLowerCase())),
      ]
    : [
        ...searchIndex(state)
          .filter((h) => h.kind === "Page")
          .map(toCommand),
        ...actionsList,
      ];

  const groups: { kind: string; items: { c: Command; index: number }[] }[] = [];
  items.forEach((c, index) => {
    const g = groups.find((x) => x.kind === (q ? c.kind : c.kind === "Page" ? "Go to" : c.kind));
    const kind = q ? c.kind : c.kind === "Page" ? "Go to" : c.kind;
    if (g) g.items.push({ c, index });
    else groups.push({ kind, items: [{ c, index }] });
  });

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Search the console"
      onClose={() => {
        reset();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="palette-input">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search pages, records and actions"
          placeholder="Search pages, approvals, staff, organizations, incidents, configuration…"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, Math.max(items.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && items[active]) {
              e.preventDefault();
              items[active].run();
            }
          }}
        />
        <kbd>Esc</kbd>
      </div>
      <div id={listId} role="listbox" aria-label="Results" className="palette-list">
        {items.length === 0 ? (
          <p className="palette-empty">No results for “{q}” that this persona may see.</p>
        ) : (
          groups.map((g) => (
            <div key={g.kind} role="group" aria-label={g.kind}>
              <p className="palette-group" aria-hidden="true">
                {g.kind}
              </p>
              {g.items.map(({ c, index }) => (
                <div
                  key={c.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className="palette-item"
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => c.run()}
                >
                  {c.kind === "Action" ? (
                    c.id === "cmd-theme" ? (
                      prefs["ui.theme"] === "light" ? (
                        <Moon size={14} aria-hidden="true" />
                      ) : (
                        <Sun size={14} aria-hidden="true" />
                      )
                    ) : (
                      <Settings size={14} aria-hidden="true" />
                    )
                  ) : (
                    <ArrowRight size={14} aria-hidden="true" />
                  )}
                  <span className="palette-text">
                    <span className="palette-label">{c.label}</span>
                    {c.detail ? <span className="palette-detail">{c.detail}</span> : null}
                  </span>
                  {index === active ? (
                    <CornerDownLeft size={13} aria-hidden="true" className="subtle" />
                  ) : null}
                </div>
              ))}
            </div>
          ))
        )}
      </div>
      <p className="palette-foot">
        Results follow the selected persona&apos;s role boundaries. ↑↓ to move · Enter to open
      </p>
    </dialog>
  );
}
