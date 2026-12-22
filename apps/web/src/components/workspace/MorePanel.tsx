"use client";

import { Ellipsis, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { can } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import {
  ENTRIES,
  GROUPS,
  MORE_GROUPS,
  orgHref,
  type EntryDef,
  type GroupId,
} from "@/preview/routes";
import { ENTRY_ICONS, GROUP_ICONS } from "./icons";

/** One line under each destination, so the overlay explains where it leads. */
export const MORE_DESCRIPTIONS: Record<string, string> = {
  activity: "What changed across the organization",
  conversations: "Threads with agents and teammates",
  "task-history": "Every task, its status and result",
  repositories: "Repositories the GitHub App can reach",
  changes: "Branches and diffs agents produced",
  reviews: "Changes waiting for a decision",
  tests: "Runs, failures and earlier attempts",
  environments: "Where changes run before release",
  findings: "Security issues to triage",
  investigations: "Cases, questions and conclusions",
  evidence: "Preserved records and their integrity",
  timeline: "Events in order, with gaps shown",
  deployments: "Releases, promotions and rollbacks",
  logs: "Search what services wrote",
  monitoring: "Health and service metrics",
};

export function moreEntries(
  role: Parameters<typeof can>[0],
): { group: GroupId; label: string; entries: EntryDef[] }[] {
  return MORE_GROUPS.map((group) => ({
    group,
    label: GROUPS.find((g) => g.id === group)!.label,
    entries: ENTRIES.filter(
      (e) =>
        e.group === group &&
        e.kind === "page" &&
        (e.capability === null || can(role, e.capability)),
    ),
  })).filter((g) => g.entries.length > 0);
}

/**
 * The More button and its overlay: a modal panel beside the sidebar over a blurred backdrop, with
 * the four groups in a grid. Native <dialog> gives the focus trap, the inert page and Escape; a
 * click on the backdrop closes it; focus returns to the button. Arrow keys move between destinations
 * (Up and Down within the reading order, Left and Right to the neighbouring group).
 */
export function MoreButton({
  currentEntry,
  onNavigate,
}: {
  currentEntry: EntryDef | null;
  onNavigate?: () => void;
}) {
  const ctx = useOrgContext();
  const [open, setOpen] = useState(false);
  // The sidebar and the phone drawer can both hold a More button: ids stay unique.
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const groups = moreEntries(ctx.role);
  const inMore = currentEntry ? MORE_GROUPS.includes(currentEntry.group) : false;
  const groupLabel = inMore ? GROUPS.find((g) => g.id === currentEntry!.group)?.label : null;

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // The panel opens level with its button. Its height is capped at the window less 1.5rem; when
      // it would run past the bottom of a short window it moves up, so every destination stays visible.
      if (anchor) {
        const limit = window.innerHeight - 12;
        const top = Math.max(12, Math.min(anchor.top, limit - d.offsetHeight));
        if (top !== anchor.top) {
          d.style.top = `${top}px`;
          setAnchor({ ...anchor, top });
        }
      }
      const current =
        d.querySelector<HTMLElement>(".more-link[aria-current=page]") ??
        d.querySelector<HTMLElement>(".more-link");
      current?.focus();
    } else if (!open && d.open) d.close();
  }, [open, anchor]);

  function show() {
    const r = buttonRef.current?.getBoundingClientRect();
    const sidebar = buttonRef.current
      ?.closest(".app-sidebar, .app-drawer")
      ?.getBoundingClientRect();
    // Beside the sidebar on wide screens, aligned with the button; a sheet on phones (CSS decides).
    if (r && sidebar && window.innerWidth >= 768)
      setAnchor({ top: Math.max(12, r.top - 8), left: sidebar.right + 12 });
    else setAnchor(null);
    setOpen(true);
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const tiles = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(".more-link") ?? []);
    const i = tiles.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const groupOf = (el: HTMLElement) => el.closest("[data-group]")?.getAttribute("data-group");
    const move = (to: HTMLElement | undefined) => {
      if (!to) return;
      e.preventDefault();
      to.focus();
    };
    if (e.key === "ArrowDown") move(tiles[(i + 1) % tiles.length]);
    else if (e.key === "ArrowUp") move(tiles[(i - 1 + tiles.length) % tiles.length]);
    else if (e.key === "Home") move(tiles[0]);
    else if (e.key === "End") move(tiles[tiles.length - 1]);
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const ids = groups.map((g) => g.group);
      const gi = ids.indexOf(groupOf(tiles[i]!) as GroupId);
      const next = ids[(gi + (e.key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
      move(tiles.find((t) => groupOf(t) === next));
    }
  }

  return (
    <li>
      <button
        ref={buttonRef}
        type="button"
        className="nav-link has-tip more-button"
        data-tip="More"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-current-section={inMore || undefined}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <Ellipsis size={20} aria-hidden="true" className="flex-none" />
        <span className="nav-label flex-1 text-left">More</span>
        {groupLabel ? <span className="af-sr-only">, current section {groupLabel}</span> : null}
      </button>
      <dialog
        ref={dialogRef}
        className="more-panel"
        aria-labelledby={`${uid}-title`}
        style={anchor ? { top: anchor.top, left: anchor.left } : undefined}
        data-anchored={anchor ? "" : undefined}
        onClose={() => {
          setOpen(false);
          buttonRef.current?.focus();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialogRef.current?.close();
        }}
      >
        <div className="more-inner" onKeyDown={onKey}>
          <header className="more-head">
            <h2 id={`${uid}-title`} className="more-title">
              More
            </h2>
            <p className="more-sub">Everything else in {ctx.org?.name ?? "this organization"}</p>
            <button
              type="button"
              className="icon-button more-close"
              aria-label="Close"
              onClick={() => dialogRef.current?.close()}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="more-grid">
            {groups.map((g) => {
              const GroupIcon = GROUP_ICONS[g.group];
              return (
                <nav
                  key={g.group}
                  className="more-group"
                  data-group={g.group}
                  aria-labelledby={`${uid}-g-${g.group}`}
                >
                  <h3 id={`${uid}-g-${g.group}`} className="more-group-title">
                    <GroupIcon size={14} aria-hidden="true" />
                    {g.label}
                  </h3>
                  <ul className="more-list">
                    {g.entries.map((e) => {
                      const Icon = ENTRY_ICONS[e.id]!;
                      const current = e.id === currentEntry?.id;
                      return (
                        // The link holds only the destination's name, so its accessible name is its visible
                        // text (WCAG 2.5.3); the line below describes it. The link covers the whole tile.
                        <li key={e.id} className="more-tile" data-current={current || undefined}>
                          <span className="more-icon" aria-hidden="true">
                            <Icon size={18} />
                          </span>
                          <span className="more-text">
                            <Link
                              href={orgHref(ctx.slug, e.path)}
                              className="more-link more-label"
                              aria-describedby={
                                MORE_DESCRIPTIONS[e.id] ? `${uid}-d-${e.id}` : undefined
                              }
                              aria-current={current ? "page" : undefined}
                              onClick={() => {
                                setOpen(false);
                                onNavigate?.();
                              }}
                            >
                              {e.label}
                            </Link>
                            {MORE_DESCRIPTIONS[e.id] ? (
                              <span id={`${uid}-d-${e.id}`} className="more-desc">
                                {MORE_DESCRIPTIONS[e.id]}
                              </span>
                            ) : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </nav>
              );
            })}
          </div>
          <p className="more-foot" aria-hidden="true">
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd> move · <kbd className="kbd">←</kbd>
            <kbd className="kbd">→</kbd> group · <kbd className="kbd">Enter</kbd> open ·{" "}
            <kbd className="kbd">Esc</kbd> close
          </p>
        </div>
      </dialog>
    </li>
  );
}
