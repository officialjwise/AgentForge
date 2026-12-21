"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { setPref } from "@/lib/prefs";
import { can } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { ENTRIES, GROUPS, orgHref } from "@/preview/routes";
import { buildSearchIndex, searchSettings, sectionById } from "@/preview/settings-nav";
import { usePreviewState, useStore } from "@/preview/store";
import { useSettingsNav } from "@/components/settings/settings-context";

const SETTINGS_INDEX = buildSearchIndex();

interface Command {
  id: string;
  label: string;
  section: string;
  keywords: string;
  /** Second label, such as where a setting lives. */
  detail?: string;
  run: () => void;
}

/**
 * Searchable navigation (combobox pattern): type to filter, arrows to move, Enter to open, Escape to
 * close. It lists every destination the preview role can open, the organization's projects and
 * tasks, settings (which open the Settings dialog over the current page, at the matching control)
 * and a few actions. Built on the native <dialog> element for focus containment.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useOrgContext();
  const { data } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const settings = useSettingsNav();
  const [query, setQuery] = useState("");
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
      if (e.settings !== undefined) {
        const location = e.settings;
        list.push({ id: `e-${e.id}`, label: e.label, section: "Settings", keywords: `settings ${group} ${e.label}`, run: () => settings.open(location) });
        continue;
      }
      list.push({ id: `e-${e.id}`, label: e.label, section: group, keywords: `${group} ${e.label}`, run: go(e.scope === "account" ? e.path : orgHref(ctx.slug, e.path)) });
    }
    for (const p of ctx.scoped.projects) list.push({ id: `p-${p.id}`, label: p.name, section: "Projects", keywords: `project ${p.slug}`, run: go(orgHref(ctx.slug, `projects/${p.slug}`)) });
    for (const t of ctx.scoped.tasks) list.push({ id: `t-${t.id}`, label: `${t.id.toUpperCase()} · ${t.title}`, section: "Tasks", keywords: `task ${t.status}`, run: go(orgHref(ctx.slug, `tasks/${t.id}`)) });
    const orgs = data.organizations.filter((o) => data.memberships.some((m) => m.orgId === o.id && m.userId === data.currentUserId));
    for (const o of orgs) if (o.slug !== ctx.slug) list.push({ id: `o-${o.id}`, label: `Switch to ${o.name}`, section: "Organizations", keywords: "organization switch", run: go(orgHref(o.slug, "")) });
    if (can(ctx.role, "projects.create")) list.push({ id: "a-project", label: "Create a project", section: "Actions", keywords: "new project", run: go(orgHref(ctx.slug, "projects/new")) });
    list.push({ id: "a-dark", label: "Use the dark theme", section: "Actions", keywords: "theme appearance", run: () => setPref("ui.theme", "dark") });
    list.push({ id: "a-light", label: "Use the light theme", section: "Actions", keywords: "theme appearance", run: () => setPref("ui.theme", "light") });
    list.push({ id: "a-settings", label: "Open settings", section: "Actions", keywords: "settings preferences account", run: () => settings.open("account") });
    list.push({ id: "a-reset", label: "Reset sample data", section: "Preview", keywords: "preview sample", run: () => store.resetData() });
    list.push({
      id: "a-signout", label: "Sign out", section: "Actions", keywords: "log out leave",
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
  const settingMatches: Command[] = q
    ? searchSettings(SETTINGS_INDEX, q, (id) => {
        const cap = sectionById(id)?.capability ?? null;
        return cap === null || can(ctx.role, cap);
      })
        .slice(0, 6)
        .map((r) => ({ id: `s-${r.id}`, label: r.label, section: "Settings", keywords: r.trail, detail: r.trail, run: () => settings.open(r.location, r.target) }))
    : [];
  const pageMatches = q ? commands.filter((c) => `${c.label} ${c.keywords}`.toLowerCase().includes(q)) : commands.filter((c) => c.id.startsWith("e-") || c.id.startsWith("a-")).slice(0, 14);
  const seen = new Set(settingMatches.map((c) => c.label));
  const results = [...pageMatches.filter((c) => !(c.section === "Settings" && seen.has(c.label))), ...settingMatches];
  const activeIndex = Math.min(active, Math.max(results.length - 1, 0));

  // Closing goes through the parent's state; the effect above closes the dialog element.
  function choose(c: Command | undefined) {
    if (!c) return;
    onClose();
    c.run();
  }

  return (
    <dialog
      ref={dialogRef}
      className="palette"
      aria-label="Search and commands"
      onClose={() => {
        setQuery("");
        setActive(0);
        onClose();
        if (opener.current instanceof HTMLElement) opener.current.focus();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialogRef.current?.close();
      }}
    >
      <div className="palette-input">
        <Search size={18} aria-hidden="true" className="subtle" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={results[activeIndex] ? `cmd-${results[activeIndex]!.id}` : undefined}
          aria-autocomplete="list"
          aria-label="Search pages, projects, tasks, settings and actions"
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
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(results[activeIndex]);
            }
          }}
        />
        <kbd className="kbd">Esc</kbd>
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className="palette-list">
        {results.length === 0 ? (
          <li role="presentation" className="palette-empty">
            No page, project, task, setting or action matches “{query}”.
          </li>
        ) : (
          results.map((c, i) => {
            const heading = i === 0 || results[i - 1]!.section !== c.section ? c.section : null;
            return (
              <li key={c.id} role="presentation">
                {heading ? <div className="palette-section" role="presentation">{heading}</div> : null}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={i === activeIndex}
                  className="palette-option"
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(c)}
                >
                  <span className="truncate">{c.label}</span>
                  {c.detail ? <span className="palette-detail">{c.detail}</span> : null}
                </div>
              </li>
            );
          })
        )}
      </ul>
      <p className="palette-hint">↑ ↓ to move · Enter to open · {results.length} result{results.length === 1 ? "" : "s"}</p>
    </dialog>
  );
}
