"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ShellFrame, type Crumb } from "@/components/shell/ShellFrame";
import { can, isPreviewRole } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { useLeaveWorkspaceReset } from "@/preview/plugins";
import { ENTRIES, MORE_GROUPS, orgHref, type EntryDef, type GroupId } from "@/preview/routes";
import { usePreviewState, useStore } from "@/preview/store";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { linkSettingsLocation } from "@/preview/settings-links";
import { CommandPalette } from "./CommandPalette";
import { InboxButton, InboxProvider } from "./Inbox";
import { Notice } from "./Notice";
import { PreviewPanel } from "./PreviewPanel";
import { SidebarBody } from "./Sidebar";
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
  useLeaveWorkspaceReset(ctx.org?.id ?? null);
  const where = whereIs(pathname);
  const entry: EntryDef | null = where.entry;
  const [paletteOpen, setPaletteOpen] = useState(false);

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

  const crumbs: Crumb[] = [];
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

  return (
    <ShellFrame
      scopeLabel={ctx.org?.name ?? ctx.slug}
      crumbs={crumbs}
      onSearch={() => setPaletteOpen(true)}
      sidebar={(placement) => (
        <SidebarBody
          currentEntry={entry}
          currentHref={pathname}
          drawer={placement.drawer}
          band={placement.band}
          drawerOpen={placement.drawerOpen}
          onOpenDrawer={placement.onOpenDrawer}
          onCloseDrawer={placement.onCloseDrawer}
          onNavigate={placement.onNavigate}
          onSearch={placement.onSearch}
          toggleRef={placement.toggleRef}
        />
      )}
      topbarEnd={
        <>
          {ctx.org && ctx.membership ? <InboxButton /> : null}
          <PreviewPanel entry={entry} />
        </>
      }
      belowTopbar={<SectionNav group={where.group} currentEntry={entry?.id ?? null} />}
      overlays={
        <>
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
          <SettingsDialog />
          <Notice />
        </>
      }
    >
      {children}
    </ShellFrame>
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
