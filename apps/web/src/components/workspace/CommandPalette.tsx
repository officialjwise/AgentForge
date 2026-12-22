"use client";

import {
  CornerDownLeft,
  FolderKanban,
  History,
  LayoutGrid,
  MessagesSquare,
  Search,
  Settings2,
  SquarePen,
  Zap,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { setPref } from "@/lib/prefs";
import { can } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { ENTRIES, GROUPS, orgHref } from "@/preview/routes";
import { buildSearchIndex, searchSettings, sectionById } from "@/preview/settings-nav";
import { usePreviewState, useStore } from "@/preview/store";
import { useSettingsNav } from "@/components/settings/settings-context";
import { ENTRY_ICONS } from "./icons";
import { SEARCH_TYPES, filterCommands, type Command, type SearchType } from "./search-model";

const SETTINGS_INDEX = buildSearchIndex();

/**
 * Search: a centred dialog with a type filter (All, Pages, Projects, Tasks, Settings, Actions),
 * recent items when the query is empty, and a footer of keyboard hints. Combobox pattern: type to
 * filter, ↑ ↓ to move, Enter to open, ← → to change type while the query is empty, ⌘ Enter to start
 * a new task with the text, Esc to close. Native <dialog> contains focus; a backdrop click closes.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useOrgContext();
  const { data, ui } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const settings = useSettingsNav();
  const [query, setQuery] = useState("");
  const [type, setType] = useState<SearchType>("all");
  const [active, setActive] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);
  const listId = useId();

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
      inputRef.current?.focus();
    } else if (!open && d.open) d.close();
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => router.push(href);
    const list: Command[] = [];
    for (const e of ENTRIES) {
      if (e.kind !== "page" || (e.capability && !can(ctx.role, e.capability))) continue;
      const group = GROUPS.find((g) => g.id === e.group)?.label ?? "";
      const icon = ENTRY_ICONS[e.id] ?? LayoutGrid;
      if (e.settings !== undefined) {
        const location = e.settings;
        list.push({
          id: `e-${e.id}`,
          type: "setting",
          label: e.label,
          detail: "Settings",
          section: "Settings",
          keywords: `settings ${group}`,
          icon,
          run: () => settings.open(location),
        });
        continue;
      }
      list.push({
        id: `e-${e.id}`,
        type: "page",
        label: e.label,
        detail: group === "Workspace" ? "Page" : group,
        section: "Pages",
        keywords: group,
        icon,
        run: go(e.scope === "account" ? e.path : orgHref(ctx.slug, e.path)),
      });
    }
    for (const p of ctx.scoped.projects)
      list.push({
        id: `p-${p.slug}`,
        type: "project",
        label: p.name,
        detail: "Project",
        section: "Projects",
        keywords: `project ${p.slug}`,
        icon: FolderKanban,
        run: go(orgHref(ctx.slug, `projects/${p.slug}`)),
      });
    for (const t of ctx.scoped.tasks)
      list.push({
        id: `t-${t.id}`,
        type: "task",
        label: t.title,
        detail: `${t.id.toUpperCase()} · ${t.status.replace(/_/g, " ")}`,
        section: "Tasks",
        keywords: `task ${t.id} ${t.status}`,
        icon: History,
        run: go(orgHref(ctx.slug, `tasks/${t.id}`)),
      });
    const orgs = data.organizations.filter((o) =>
      data.memberships.some((m) => m.orgId === o.id && m.userId === data.currentUserId),
    );
    for (const o of orgs)
      if (o.slug !== ctx.slug)
        list.push({
          id: `o-${o.id}`,
          type: "action",
          label: `Switch to ${o.name}`,
          detail: "Organization",
          section: "Actions",
          keywords: "organization switch",
          icon: Zap,
          run: go(orgHref(o.slug, "")),
        });
    if (can(ctx.role, "tasks.create"))
      list.push({
        id: "a-task",
        type: "action",
        label: "New task",
        section: "Actions",
        keywords: "create start task",
        icon: SquarePen,
        run: go(orgHref(ctx.slug, "tasks/new")),
      });
    if (can(ctx.role, "projects.create"))
      list.push({
        id: "a-project",
        type: "action",
        label: "Create a project",
        section: "Actions",
        keywords: "new project",
        icon: FolderKanban,
        run: go(orgHref(ctx.slug, "projects/new")),
      });
    list.push({
      id: "a-dark",
      type: "action",
      label: "Use the dark theme",
      section: "Actions",
      keywords: "theme appearance",
      icon: Zap,
      run: () => setPref("ui.theme", "dark"),
    });
    list.push({
      id: "a-light",
      type: "action",
      label: "Use the light theme",
      section: "Actions",
      keywords: "theme appearance",
      icon: Zap,
      run: () => setPref("ui.theme", "light"),
    });
    list.push({
      id: "a-settings",
      type: "action",
      label: "Open settings",
      section: "Actions",
      keywords: "settings preferences account",
      icon: Settings2,
      run: () => settings.open("account"),
    });
    list.push({
      id: "a-signout",
      type: "action",
      label: "Sign out",
      section: "Actions",
      keywords: "log out leave",
      icon: Zap,
      run: () => {
        store.signOut("signed-out");
        router.push("/auth/signed-out");
      },
    });
    return list;
  }, [ctx, data, router, store, settings]);

  const q = query.trim().toLowerCase();
  // Settings matches come from the same index as the dialog's own search, so "invoice" or "rows"
  // land on the control itself rather than only on a section.
  const settingMatches: Command[] =
    q && (type === "all" || type === "setting")
      ? searchSettings(SETTINGS_INDEX, q, (id) => {
          const cap = sectionById(id)?.capability ?? null;
          return cap === null || can(ctx.role, cap);
        })
          .slice(0, 6)
          .map((r) => ({
            id: `s-${r.id}`,
            type: "setting" as const,
            label: r.label,
            detail: r.trail,
            section: "Settings",
            keywords: r.trail,
            icon: Settings2,
            run: () => settings.open(r.location, r.target),
          }))
      : [];

  // With no query: recently opened items first.
  const recents: Command[] = q
    ? []
    : (ui.recents[ctx.org?.id ?? ""] ?? [])
        .slice(0, 5)
        .map((ref): Command | null => {
          const [kind, id] = ref.split(":");
          const found =
            kind === "project"
              ? commands.find((x) => x.id === `p-${id}`)
              : kind === "task"
                ? commands.find((x) => x.id === `t-${id}`)
                : null;
          if (found) return { ...found, id: `r-${found.id}`, section: "Recent" };
          const conv =
            kind === "conversation" ? ctx.scoped.conversations.find((x) => x.id === id) : undefined;
          return conv
            ? {
                id: `r-c-${conv.id}`,
                type: "page",
                label: conv.title,
                detail: "Conversation",
                section: "Recent",
                keywords: "conversation",
                icon: MessagesSquare,
                run: () => router.push(orgHref(ctx.slug, `conversations/${conv.id}`)),
              }
            : null;
        })
        .filter((c): c is Command => c !== null && (type === "all" || c.type === type));

  const base = filterCommands(commands, query, type);
  const seen = new Set(settingMatches.map((c) => c.label));
  const others = q
    ? base.filter((c) => !(c.type === "setting" && seen.has(c.label)))
    : type === "all"
      ? base.filter((c) => c.type === "page" || c.type === "action").slice(0, 12)
      : base.slice(0, 40);
  const results = [...recents, ...others, ...settingMatches];
  const activeIndex = Math.min(active, Math.max(results.length - 1, 0));
  const canCompose = can(ctx.role, "tasks.create");

  // Closing goes through the parent's state; the effect above closes the dialog element.
  function choose(c: Command | undefined) {
    if (!c) return;
    onClose();
    c.run();
  }
  function changeType(delta: number) {
    const i = SEARCH_TYPES.findIndex((t) => t.id === type);
    setType(SEARCH_TYPES[(i + delta + SEARCH_TYPES.length) % SEARCH_TYPES.length]!.id);
    setActive(0);
  }
  function composeTask() {
    const text = query.trim();
    if (!text || !canCompose) return;
    onClose();
    router.push(
      `${orgHref(ctx.slug, "tasks/new")}?prompt=${encodeURIComponent(text.slice(0, 4000))}`,
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="palette"
      aria-labelledby="palette-title"
      onClose={() => {
        setQuery("");
        setType("all");
        setActive(0);
        onClose();
        if (opener.current instanceof HTMLElement) opener.current.focus();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialogRef.current?.close();
      }}
    >
      <div className="palette-head">
        <h2 id="palette-title" className="palette-title">
          Search
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close search"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="palette-input">
        <Search size={18} aria-hidden="true" className="subtle flex-none" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={
            results[activeIndex] ? `cmd-${results[activeIndex]!.id}` : undefined
          }
          aria-autocomplete="list"
          aria-label="Search pages, projects, tasks, settings and actions"
          aria-describedby="palette-keys"
          placeholder="Search pages, projects, tasks and settings"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              composeTask();
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(results[activeIndex]);
            } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && query === "") {
              e.preventDefault();
              changeType(e.key === "ArrowRight" ? 1 : -1);
            }
          }}
        />
      </div>
      <div className="palette-types" role="group" aria-label="Result type">
        {SEARCH_TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            className="palette-type"
            aria-pressed={type === t.id}
            onClick={() => {
              setType(t.id);
              setActive(0);
              inputRef.current?.focus();
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className="palette-list">
        {results.length === 0 ? (
          <li role="presentation" className="palette-empty">
            {q ? (
              <>
                No{" "}
                {type === "all"
                  ? "page, project, task, setting or action"
                  : SEARCH_TYPES.find((t) => t.id === type)!.label.toLowerCase()}{" "}
                matches “{query}”.
              </>
            ) : (
              "Nothing here yet."
            )}
          </li>
        ) : (
          results.map((c, i) => {
            const heading = i === 0 || results[i - 1]!.section !== c.section ? c.section : null;
            const Icon = c.icon;
            return (
              <li key={c.id} role="presentation">
                {heading ? (
                  <div className="palette-section" role="presentation">
                    {heading}
                  </div>
                ) : null}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={i === activeIndex}
                  className="palette-option"
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(c)}
                >
                  <Icon size={17} aria-hidden="true" className="palette-icon" />
                  <span className="palette-label">
                    <span className="palette-name">{c.label}</span>
                    {c.detail ? <span className="palette-detail"> · {c.detail}</span> : null}
                  </span>
                  <span className="palette-enter" aria-hidden="true">
                    <CornerDownLeft size={14} />
                  </span>
                </div>
              </li>
            );
          })
        )}
      </ul>
      <p id="palette-keys" className="palette-foot">
        <span>
          Close <kbd className="kbd">Esc</kbd>
        </span>
        <span>
          Change type <kbd className="kbd">←</kbd>
          <kbd className="kbd">→</kbd>
        </span>
        <span>
          Open <kbd className="kbd">↵</kbd>
        </span>
        {canCompose ? (
          <span className="palette-foot-end">
            New task with this text <kbd className="kbd">⌘</kbd>
            <kbd className="kbd">↵</kbd>
          </span>
        ) : null}
        <span className="af-sr-only" role="status">
          {results.length} result{results.length === 1 ? "" : "s"}
        </span>
      </p>
    </dialog>
  );
}
