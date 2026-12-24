"use client";

import { ChevronRight, Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { shellLayout } from "@/lib/prefs";
import { can, isPreviewRole } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { useLeaveWorkspaceReset } from "@/preview/plugins";
import { ENTRIES, MORE_GROUPS, orgHref, type EntryDef, type GroupId } from "@/preview/routes";
import { usePreviewState, useStore } from "@/preview/store";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { SettingsNavProvider, useSettingsNav } from "@/components/settings/settings-context";
import { linkSettingsLocation } from "@/preview/settings-links";
import { CommandPalette } from "./CommandPalette";
import { InboxButton, InboxProvider } from "./Inbox";
import { Notice } from "./Notice";
import { PreviewPanel } from "./PreviewPanel";
import { DRAWER_ID, SIDEBAR_ID, SidebarBody } from "./Sidebar";
import { useViewportBand } from "./viewport";
import { entityLabel, groupLabel, whereIs } from "./where";

/** Subnavigation inside a section opened from More: one link per page of the group. */
function SectionNav({
  group,
  currentEntry,
}: {
  group: GroupId | null;
  currentEntry: string | null;
}) {
  const ctx = useOrgContext();
  if (!group || !MORE_GROUPS.includes(group)) return null;
  const entries = ENTRIES.filter(
    (e) =>
      e.group === group &&
      e.kind === "page" &&
      (e.capability === null || can(ctx.role, e.capability)),
  );
  if (entries.length < 2) return null;
  return (
    <nav aria-label={`${groupLabel(group)} pages`} className="section-nav">
      {entries.map((e) => (
        <Link
          key={e.id}
          href={orgHref(ctx.slug, e.path)}
          aria-current={e.id === currentEntry ? "page" : undefined}
        >
          {e.label}
        </Link>
      ))}
    </nav>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const ctx = useOrgContext();
  const store = useStore();
  const { data } = usePreviewState();
  const settings = useSettingsNav();
  useLeaveWorkspaceReset(ctx.org?.id ?? null);
  const band = useViewportBand();
  const where = whereIs(pathname);
  const entry: EntryDef | null = where.entry;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const lastPath = useRef(pathname);

  // Keep the preview session in step with the URL: the organization opened, and a role from ?as=.
  useEffect(() => {
    if (where.kind === "org" && ctx.org && ctx.membership) store.setLastOrg(ctx.org.slug);
  }, [where.kind, ctx.org, ctx.membership, store]);
  useEffect(() => {
    const as = new URLSearchParams(window.location.search).get("as");
    if (isPreviewRole(as)) store.setRole(as);
  }, [pathname, store]);

  // Recent items: projects, tasks and conversations you open.
  useEffect(() => {
    const m = where.match;
    if (!m || !ctx.org) return;
    const p = m.params;
    if (m.route.screen === "project" && ctx.scoped.projects.some((x) => x.slug === p.project))
      store.visit(ctx.org.id, `project:${p.project}`);
    if (m.route.screen === "task" && ctx.scoped.tasks.some((x) => x.id === p.task))
      store.visit(ctx.org.id, `task:${p.task}`);
    if (
      m.route.screen === "conversation" &&
      ctx.scoped.conversations.some((x) => x.id === p.conversation)
    )
      store.visit(ctx.org.id, `conversation:${p.conversation}`);
  }, [where.match, ctx.org, ctx.scoped, store]);

  // The layout attribute follows the window width; the stored preference is never changed by it.
  useEffect(() => {
    const root = document.documentElement;
    const update = () =>
      root.setAttribute(
        "data-layout",
        shellLayout(window.innerWidth, root.getAttribute("data-sidebar") === "collapsed"),
      );
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (drawerOpen && !dialog.open) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    }
    if (!drawerOpen && dialog.open) dialog.close();
  }, [drawerOpen]);

  // Navigating closes the drawer; so does growing to the full-sidebar width.
  useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      drawerRef.current?.close();
    }
  }, [pathname]);
  useEffect(() => {
    if (band === "desktop") drawerRef.current?.close();
  }, [band]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const settingsSearch = document.getElementById("settings-search");
        if (settingsSearch && settingsSearch.closest("dialog[open]")) settingsSearch.focus();
        else setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const crumbs: { label: string; href?: string }[] = [];
  if (where.match && entry) {
    if (entry.group !== "primary") crumbs.push({ label: groupLabel(entry.group) });
    const detail = entityLabel(where.match, data);
    const listHref = orgHref(ctx.slug, entry.path);
    if (where.match.route.pattern.includes(":")) {
      crumbs.push({ label: entry.label, href: listHref });
      crumbs.push({ label: detail ?? where.match.route.title });
    } else if (where.match.route.screen === "project-new") {
      crumbs.push({ label: entry.label, href: listHref });
      crumbs.push({ label: "New project" });
    } else {
      crumbs.push({ label: entry.label });
    }
  }

  const openDrawer = () => setDrawerOpen(true);

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      <aside id={SIDEBAR_ID} className="app-sidebar" aria-label="AgentForge navigation">
        <SidebarBody
          currentEntry={entry}
          currentHref={pathname}
          band={band}
          drawerOpen={drawerOpen}
          onOpenDrawer={openDrawer}
          onSearch={() => setPaletteOpen(true)}
          toggleRef={toggleRef}
        />
      </aside>

      <dialog
        ref={drawerRef}
        id={DRAWER_ID}
        className="app-drawer"
        aria-label="Navigation"
        onClose={() => {
          setDrawerOpen(false);
          const back =
            opener.current ?? (band === "tablet" ? toggleRef.current : menuButtonRef.current);
          if (back?.isConnected) back.focus();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setDrawerOpen(false);
        }}
      >
        {drawerOpen ? (
          <SidebarBody
            currentEntry={entry}
            currentHref={pathname}
            drawer
            band={band}
            drawerOpen
            onOpenDrawer={openDrawer}
            onCloseDrawer={() => setDrawerOpen(false)}
            onNavigate={() => setDrawerOpen(false)}
            onSearch={() => {
              setDrawerOpen(false);
              setPaletteOpen(true);
            }}
          />
        ) : null}
      </dialog>

      <div className="app-main">
        <header className="app-topbar">
          <button
            ref={menuButtonRef}
            type="button"
            className="icon-button menu-button"
            aria-label="Open navigation menu"
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            aria-controls={DRAWER_ID}
            onClick={openDrawer}
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="breadcrumbs">
              <li className="crumb-org">{ctx.org?.name ?? ctx.slug}</li>
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  <li key={`${crumb.label}-${index}`} className={last ? undefined : "crumb-mid"}>
                    <ChevronRight
                      size={14}
                      aria-hidden="true"
                      className="crumb-sep flex-none subtle"
                    />
                    {crumb.href && !last ? (
                      <Link href={crumb.href} className="crumb-link">
                        {crumb.label}
                      </Link>
                    ) : (
                      <span aria-current={last ? "page" : undefined} className="truncate">
                        {crumb.label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
          {ctx.org && ctx.membership ? <InboxButton /> : null}
          <PreviewPanel entry={entry} />
        </header>

        <SectionNav group={where.group} currentEntry={entry?.id ?? null} />

        <main
          id="main"
          tabIndex={-1}
          className="app-content outline-none"
          data-settings-open={settings.raw !== null || undefined}
        >
          {children}
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <SettingsDialog />
      <Notice />
    </div>
  );
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const ctx = useOrgContext();
  return (
    <SettingsNavProvider
      linkLocation={(url, currentPath) => linkSettingsLocation(url, currentPath, ctx.slug)}
    >
      <InboxProvider>
        <Shell>{children}</Shell>
      </InboxProvider>
    </SettingsNavProvider>
  );
}
