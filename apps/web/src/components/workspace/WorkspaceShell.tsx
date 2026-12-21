"use client";

import { ChevronDown, ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, Search, SquarePen, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar } from "@agentforge/ui/react";
import { setPref, usePrefs } from "@/lib/prefs";
import { can, isPreviewRole, ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { ENTRIES, orgHref, type EntryDef, type GroupId } from "@/preview/routes";
import { usePreviewState, useStore } from "@/preview/store";
import { CommandPalette } from "./CommandPalette";
import { ENTRY_ICONS, GROUP_ICONS } from "./icons";
import { MenuButton, type MenuItem } from "./Menu";
import { Notice } from "./Notice";
import { PreviewBar } from "./PreviewBar";
import { entityLabel, groupLabel, whereIs } from "./where";
import { Mark } from "@/components/shell/Logo";

const SignOutIcon = ENTRY_ICONS["sign-out"]!;
const SIDEBAR_GROUPS: readonly GroupId[] = ["workspace", "ai", "development", "security", "operations", "organization", "billing"];

function entryHref(entry: EntryDef, orgSlug: string): string {
  return entry.scope === "account" ? entry.path : orgHref(orgSlug, entry.path);
}

/** Entries of a group the current preview role can open. */
function visibleEntries(group: GroupId, role: Parameters<typeof can>[0]): EntryDef[] {
  return ENTRIES.filter((e) => e.group === group && e.kind === "page" && (e.capability === null || can(role, e.capability)));
}

function OrgSwitcher({ drawer }: { drawer?: boolean }) {
  const ctx = useOrgContext();
  const { data } = usePreviewState();
  const orgs = data.organizations.filter((o) => data.memberships.some((m) => m.orgId === o.id && m.userId === data.currentUserId));
  const items: MenuItem[] = [
    { type: "heading", label: "Switch organization" },
    ...orgs.map((o): MenuItem => ({ type: "link", href: orgHref(o.slug, ""), label: o.name, detail: o.isNew ? "New · no data yet" : `${o.planId[0]!.toUpperCase()}${o.planId.slice(1)} plan (sample)`, current: o.slug === ctx.org?.slug })),
    { type: "separator" },
    { type: "link", href: "/account/organizations", label: "All organizations" },
    { type: "link", href: "/auth/select-organization?first=1", label: "Create organization" },
  ];
  const name = ctx.org?.name ?? "No organization";
  return (
    <MenuButton menuLabel="Organizations" items={items} className={`org-switch ${drawer ? "" : "rail-center"}`}>
      <span className="org-tile" aria-hidden="true">
        {name
          .split(/\s+/)
          .filter((w) => /[A-Za-z]/.test(w))
          .slice(0, 2)
          .map((w) => w[0])
          .join("")}
      </span>
      {/* Named by its content, so the accessible name always contains the visible text. In the
          rail the text is visually hidden but still read. */}
      <span className="rail-sr min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-medium">{name}</span>
        <span className="subtle block truncate text-xs">{ROLE_LABELS[ctx.role]} · preview role</span>
      </span>
      <span className="af-sr-only">, switch organization</span>
      <ChevronDown size={16} aria-hidden="true" className="rail-hide subtle flex-none" />
    </MenuButton>
  );
}

function GroupNav({ currentEntry, drawer, onNavigate }: { currentEntry: string | null; drawer?: boolean; onNavigate?: () => void }) {
  const ctx = useOrgContext();
  const currentGroup = ENTRIES.find((e) => e.id === currentEntry)?.group ?? null;
  const [opened, setOpened] = useState<ReadonlySet<GroupId>>(() => new Set<GroupId>(["workspace", "ai"]));
  const groups = SIDEBAR_GROUPS.map((id) => ({ id, entries: visibleEntries(id, ctx.role) })).filter((g) => g.entries.length > 0);
  const suffix = drawer ? "d" : "s";

  return (
    <nav aria-label="Primary" className="group-nav">
      {/* Expanded sidebar and drawer: collapsible groups. */}
      <div className="group-nav-full">
        {groups.map((g) => {
          const isCurrent = g.id === currentGroup;
          const isOpen = isCurrent || opened.has(g.id);
          const GroupIcon = GROUP_ICONS[g.id];
          return (
            <div key={g.id} className="nav-group">
              <button
                type="button"
                className="nav-group-button"
                aria-expanded={isOpen}
                aria-controls={`grp-${g.id}-${suffix}`}
                data-current={isCurrent || undefined}
                onClick={() =>
                  setOpened((prev) => {
                    const next = new Set(prev);
                    if (next.has(g.id)) next.delete(g.id);
                    else next.add(g.id);
                    return next;
                  })
                }
              >
                <GroupIcon size={16} aria-hidden="true" className="flex-none" />
                <span className="flex-1 truncate text-left">{groupLabel(g.id)}</span>
                <ChevronRight size={14} aria-hidden="true" className="nav-chevron flex-none" />
              </button>
              <ul id={`grp-${g.id}-${suffix}`} className="nav-list" hidden={!isOpen}>
                {g.entries.map((entry) => {
                  const Icon = ENTRY_ICONS[entry.id]!;
                  return (
                    <li key={entry.id}>
                      <Link href={entryHref(entry, ctx.slug)} className="nav-link" aria-current={entry.id === currentEntry ? "page" : undefined} onClick={onNavigate}>
                        <Icon size={17} aria-hidden="true" className="flex-none" />
                        <span className="nav-label">{entry.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      {/* Icon rail: one link per group, to its first page; the group's other pages are tabs above the content. */}
      {!drawer ? (
        <ul className="group-nav-rail nav-list">
          {groups.map((g) => {
            const GroupIcon = GROUP_ICONS[g.id];
            return (
              <li key={g.id}>
                <Link href={entryHref(g.entries[0]!, ctx.slug)} className="nav-link" data-tip={groupLabel(g.id)} aria-current={g.id === currentGroup ? "page" : undefined}>
                  <GroupIcon size={18} aria-hidden="true" className="flex-none" />
                  <span className="nav-label">{groupLabel(g.id)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </nav>
  );
}

function SidebarBody({ currentEntry, drawer, onNavigate, onSearch }: { currentEntry: string | null; drawer?: boolean; onNavigate?: () => void; onSearch: () => void }) {
  const ctx = useOrgContext();
  const prefs = usePrefs();
  const collapsed = prefs["ui.sidebar.collapsed"];
  const settingsEntry = visibleEntries("settings", ctx.role)[0];
  const settingsCurrent = ENTRIES.find((e) => e.id === currentEntry)?.group === "settings";
  return (
    <>
      <Link href={orgHref(ctx.slug, "")} className="brand-link" onClick={onNavigate} aria-label="AgentForge home">
        <Mark size={26} />
        <span className="brand-name rail-hide">AgentForge</span>
      </Link>
      <OrgSwitcher drawer={drawer} />
      <div className="sidebar-actions">
        {ctx.can("tasks.create") ? (
          <Link href={orgHref(ctx.slug, "tasks/new")} className="af-btn sidebar-primary" data-variant="primary" data-size="sm" data-tip="New task" onClick={onNavigate}>
            <SquarePen size={16} aria-hidden="true" />
            <span className="nav-label">New task</span>
          </Link>
        ) : null}
        <button type="button" className="sidebar-search" data-tip="Search" onClick={onSearch} aria-keyshortcuts="Meta+K Control+K">
          <Search size={16} aria-hidden="true" className="flex-none" />
          <span className="nav-label flex-1 text-left">Search</span>
          <kbd className="rail-hide kbd">⌘K</kbd>
        </button>
      </div>
      <GroupNav currentEntry={currentEntry} drawer={drawer} onNavigate={onNavigate} />
      <div className="sidebar-footer">
        {settingsEntry ? (
          <Link href={entryHref(settingsEntry, ctx.slug)} className="nav-link" data-tip="Settings" aria-current={settingsCurrent ? "page" : undefined} onClick={onNavigate}>
            <GROUP_ICONS.settings size={17} aria-hidden="true" className="flex-none" />
            <span className="nav-label">Settings</span>
          </Link>
        ) : null}
        {!drawer ? (
          <button
            type="button"
            className="nav-link collapse-button"
            aria-pressed={collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            data-tip={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setPref("ui.sidebar.collapsed", !collapsed)}
          >
            {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" className="flex-none" /> : <PanelLeftClose size={17} aria-hidden="true" className="flex-none" />}
            <span className="nav-label">{collapsed ? "Expand sidebar" : "Collapse sidebar"}</span>
          </button>
        ) : null}
      </div>
    </>
  );
}

function AccountMenu() {
  const { data } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const me = data.profile;
  const items: MenuItem[] = [
    { type: "heading", label: `${me.name} · ${me.email}` },
    ...ENTRIES.filter((e) => e.group === "account" && e.kind === "page").map((e): MenuItem => {
      const Icon = ENTRY_ICONS[e.id]!;
      return { type: "link", href: e.path, label: e.label, icon: <Icon size={16} />, current: pathname === e.path };
    }),
    { type: "separator" },
    {
      type: "action",
      label: "Sign out",
      danger: true,
      icon: <SignOutIcon size={16} />,
      onSelect: () => {
        store.signOut("signed-out");
        router.push("/auth/signed-out");
      },
    },
  ];
  return (
    <MenuButton menuLabel="Account" items={items} className="account-button" align="end">
      <Avatar name={me.name} size="sm" />
      <span className="af-sr-only">Account: {me.name}</span>
      <ChevronDown size={14} aria-hidden="true" className="subtle" />
    </MenuButton>
  );
}

function GroupTabs({ group, currentEntry }: { group: GroupId | null; currentEntry: string | null }) {
  const ctx = useOrgContext();
  if (!group || group === "settings" || group === "account") return null;
  const entries = visibleEntries(group, ctx.role);
  if (entries.length < 2) return null;
  return (
    <nav aria-label={`${groupLabel(group)} pages`} className="group-tabs">
      {entries.map((e) => (
        <Link key={e.id} href={entryHref(e, ctx.slug)} aria-current={e.id === currentEntry ? "page" : undefined}>
          {e.label}
        </Link>
      ))}
    </nav>
  );
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const ctx = useOrgContext();
  const store = useStore();
  const { data } = usePreviewState();
  const where = whereIs(pathname);
  const currentEntry = where.entry?.id ?? null;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const lastPath = useRef(pathname);

  // Keep the preview session in step with the URL: the organization opened, and a role from ?as=.
  useEffect(() => {
    if (where.kind === "org" && ctx.org && ctx.membership) store.setLastOrg(ctx.org.slug);
  }, [where.kind, ctx.org, ctx.membership, store]);
  useEffect(() => {
    const as = new URLSearchParams(window.location.search).get("as");
    if (isPreviewRole(as)) store.setRole(as);
  }, [pathname, store]);

  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (drawerOpen && !dialog.open) dialog.showModal();
    if (!drawerOpen && dialog.open) dialog.close();
  }, [drawerOpen]);

  useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      drawerRef.current?.close();
    }
  }, [pathname]);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const onChange = () => {
      if (query.matches) drawerRef.current?.close();
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const crumbs: { label: string; href?: string }[] = [];
  if (where.kind === "account") {
    crumbs.push({ label: "Account" }, { label: where.entry?.label ?? "Account" });
  } else if (where.match && where.entry) {
    crumbs.push({ label: groupLabel(where.group) });
    const detail = entityLabel(where.match, data);
    const listHref = orgHref(ctx.slug, where.entry.path);
    if (where.match.route.pattern.includes(":") || where.match.route.screen === "project-new" || where.match.route.screen === "plan-change") {
      crumbs.push({ label: where.entry.label, href: listHref });
      crumbs.push({ label: detail ?? where.match.route.title });
    } else {
      crumbs.push({ label: where.match.route.pattern.startsWith("settings") ? `Settings · ${where.entry.label}` : where.entry.label });
    }
  }

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      <aside className="app-sidebar" aria-label="AgentForge navigation">
        <SidebarBody currentEntry={currentEntry} onSearch={() => setPaletteOpen(true)} />
      </aside>

      <dialog
        ref={drawerRef}
        className="app-drawer"
        aria-label="Navigation"
        onClose={() => {
          setDrawerOpen(false);
          menuButtonRef.current?.focus();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setDrawerOpen(false);
        }}
      >
        <div className="flex items-center justify-end">
          <button type="button" className="icon-button" aria-label="Close navigation menu" onClick={() => setDrawerOpen(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <SidebarBody
          currentEntry={currentEntry}
          drawer
          onNavigate={() => setDrawerOpen(false)}
          onSearch={() => {
            setDrawerOpen(false);
            setPaletteOpen(true);
          }}
        />
      </dialog>

      <div className="app-main">
        <header className="app-topbar">
          <button ref={menuButtonRef} type="button" className="icon-button menu-button" aria-label="Open navigation menu" aria-haspopup="dialog" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
            <Menu size={20} aria-hidden="true" />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="breadcrumbs">
              <li className="crumb-org">{where.kind === "account" ? data.profile.name : ctx.org?.name ?? ctx.slug}</li>
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  <li key={`${crumb.label}-${index}`} className={index === 0 && crumbs.length > 1 ? "crumb-group" : undefined}>
                    <ChevronRight size={14} aria-hidden="true" className="crumb-sep flex-none subtle" />
                    {crumb.href && !last ? (
                      <Link href={crumb.href} style={{ color: "inherit" }}>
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
          <button type="button" className="icon-button topbar-search" aria-label="Search and commands" aria-keyshortcuts="Meta+K Control+K" onClick={() => setPaletteOpen(true)}>
            <Search size={18} aria-hidden="true" />
          </button>
          <AccountMenu />
        </header>

        <PreviewBar />
        <GroupTabs group={where.group} currentEntry={currentEntry} />

        <main id="main" tabIndex={-1} className="app-content outline-none">
          {children}
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <Notice />
    </div>
  );
}
