"use client";

import {
  Bot,
  ChevronRight,
  ChevronsUpDown,
  FolderKanban,
  History,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  Search,
  Settings,
  SquarePen,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type Ref } from "react";
import { Avatar } from "@agentforge/ui/react";
import { orgStatusNote } from "@/lib/org-status";
import { setPref, usePrefs } from "@/lib/prefs";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext, type OrgContext } from "@/preview/context";
import { ENTRIES, orgHref, type EntryDef } from "@/preview/routes";
import { usePreviewState, useStore, type ItemRef } from "@/preview/store";
import { Mark } from "@/components/shell/Logo";
import { useSettingsNav } from "@/components/settings/settings-context";
import { ENTRY_ICONS } from "./icons";
import { MenuButton, type MenuItem } from "./Menu";
import { MoreButton } from "./MorePanel";
import type { ViewportBand } from "./viewport";

const SignOutIcon = ENTRY_ICONS["sign-out"]!;

export const SIDEBAR_ID = "app-sidebar";
export const DRAWER_ID = "app-drawer";

/**
 * The one sidebar toggle. It stays in the sidebar header in both states. On wide screens it expands
 * or collapses the sidebar and remembers the choice (ui.sidebar.collapsed, this device). In the
 * 768-1023 px band the sidebar is always a rail, and the toggle opens the full sidebar as a drawer
 * instead, so a narrow window never rewrites the wide-screen preference.
 */
export function SidebarToggle({
  band,
  drawerOpen,
  onOpenDrawer,
  buttonRef,
}: {
  band: ViewportBand;
  drawerOpen: boolean;
  onOpenDrawer: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const prefs = usePrefs();
  const collapsed = prefs["ui.sidebar.collapsed"];
  const tablet = band === "tablet";
  const expanded = tablet ? drawerOpen : !collapsed;
  const label = expanded ? "Collapse sidebar" : "Expand sidebar";
  return (
    <button
      ref={buttonRef}
      type="button"
      className="icon-button sidebar-toggle has-tip"
      aria-label={label}
      data-tip={label}
      aria-expanded={expanded}
      aria-controls={tablet ? DRAWER_ID : SIDEBAR_ID}
      onClick={() => (tablet ? onOpenDrawer() : setPref("ui.sidebar.collapsed", !collapsed))}
    >
      {expanded ? (
        <PanelLeftClose size={20} aria-hidden="true" />
      ) : (
        <PanelLeftOpen size={20} aria-hidden="true" />
      )}
    </button>
  );
}

function NavItem({
  href,
  label,
  icon,
  current,
  onNavigate,
  primary,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  current: boolean;
  onNavigate?: () => void;
  primary?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        className={`nav-link has-tip${primary ? " nav-primary" : ""}`}
        data-tip={label}
        aria-current={current ? "page" : undefined}
        onClick={onNavigate}
      >
        {icon}
        <span className="nav-label">{label}</span>
      </Link>
    </li>
  );
}

interface ResolvedItem {
  ref: ItemRef;
  label: string;
  href: string;
  kind: "project" | "task" | "conversation";
}

function resolve(ref: ItemRef, ctx: OrgContext): ResolvedItem | null {
  const [kind, id] = ref.split(":") as [ResolvedItem["kind"], string];
  if (kind === "project") {
    const p = ctx.scoped.projects.find((x) => x.slug === id);
    return p ? { ref, kind, label: p.name, href: ctx.href(`projects/${p.slug}`) } : null;
  }
  if (kind === "task") {
    const t = ctx.scoped.tasks.find((x) => x.id === id);
    return t ? { ref, kind, label: t.title, href: ctx.href(`tasks/${t.id}`) } : null;
  }
  const c = ctx.scoped.conversations.find((x) => x.id === id);
  return c ? { ref, kind, label: c.title, href: ctx.href(`conversations/${c.id}`) } : null;
}

const KIND_ICONS = { project: FolderKanban, task: History, conversation: MessagesSquare } as const;
const KIND_LABELS = { project: "Project", task: "Task", conversation: "Conversation" } as const;

function ItemList({
  id,
  title,
  items,
  pinned,
  currentHref,
  onNavigate,
}: {
  id: string;
  title: string;
  items: ResolvedItem[];
  pinned: boolean;
  currentHref: string;
  onNavigate?: () => void;
}) {
  const ctx = useOrgContext();
  const store = useStore();
  const [open, setOpen] = useState(true);
  const listId = `${id}-list`;
  return (
    <section className="side-list" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="side-list-heading">
        <button
          type="button"
          className="side-list-toggle"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronRight size={14} aria-hidden="true" className="nav-chevron" />
          {title}
          <span className="side-list-count">{items.length}</span>
        </button>
      </h2>
      <ul id={listId} className="side-items" hidden={!open}>
        {items.length === 0 ? (
          <li className="side-empty">
            {pinned
              ? "Pin a project, task or conversation to keep it here."
              : "Projects, tasks and conversations you open appear here."}
          </li>
        ) : (
          items.map((item) => {
            const Icon = KIND_ICONS[item.kind];
            return (
              <li key={item.ref} className="side-item">
                <Link
                  href={item.href}
                  className="side-link"
                  aria-current={item.href === currentHref ? "page" : undefined}
                  onClick={onNavigate}
                >
                  <Icon size={16} aria-hidden="true" className="flex-none subtle" />
                  <span className="truncate">{item.label}</span>
                  <span className="af-sr-only">, {KIND_LABELS[item.kind].toLowerCase()}</span>
                </Link>
                <button
                  type="button"
                  className="side-pin"
                  aria-label={`${pinned ? "Unpin" : "Pin"} ${item.label}`}
                  title={pinned ? "Unpin" : "Pin"}
                  onClick={() => ctx.org && store.togglePin(ctx.org.id, item.ref, item.label)}
                >
                  {pinned ? (
                    <PinOff size={14} aria-hidden="true" />
                  ) : (
                    <Pin size={14} aria-hidden="true" />
                  )}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}

/** The organization's active projects, so the space under the primary entries leads somewhere. */
function ProjectList({
  id,
  currentHref,
  onNavigate,
}: {
  id: string;
  currentHref: string;
  onNavigate?: () => void;
}) {
  const ctx = useOrgContext();
  const [open, setOpen] = useState(true);
  const projects = ctx.scoped.projects.filter((p) => p.status === "active").slice(0, 6);
  const listId = `${id}-list`;
  return (
    <section className="side-list" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="side-list-heading">
        <button
          type="button"
          className="side-list-toggle"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronRight size={14} aria-hidden="true" className="nav-chevron" />
          Projects
          <span className="side-list-count">{projects.length}</span>
        </button>
      </h2>
      <ul id={listId} className="side-items" hidden={!open}>
        {projects.length === 0 ? (
          <li className="side-empty">
            {ctx.can("projects.create") ? (
              <Link href={ctx.href("projects/new")} className="side-link" onClick={onNavigate}>
                <Plus size={16} aria-hidden="true" className="flex-none subtle" />
                <span className="truncate">Create a project</span>
              </Link>
            ) : (
              "No projects yet."
            )}
          </li>
        ) : (
          projects.map((p) => {
            const href = ctx.href(`projects/${p.slug}`);
            return (
              <li key={p.id} className="side-item">
                <Link
                  href={href}
                  className="side-link"
                  aria-current={href === currentHref ? "page" : undefined}
                  onClick={onNavigate}
                >
                  <span className="side-project-chip" aria-hidden="true" data-hue={hue(p.slug)}>
                    {p.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="truncate">{p.name}</span>
                  <span className="af-sr-only">, project</span>
                </Link>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}

/** A stable colour slot (0-5) for a project chip, from its identifier. */
function hue(slug: string): number {
  let h = 0;
  for (const c of slug) h = (h * 31 + c.charCodeAt(0)) % 997;
  return h % 6;
}

function AccountArea() {
  const ctx = useOrgContext();
  const { data } = usePreviewState();
  const store = useStore();
  const router = useRouter();
  const settings = useSettingsNav();
  const me = data.profile;
  const orgs = data.organizations.filter((o) =>
    data.memberships.some((m) => m.orgId === o.id && m.userId === data.currentUserId),
  );
  const items: MenuItem[] = [
    {
      type: "action",
      label: me.name,
      detail: me.email,
      icon: <Avatar name={me.name} size="sm" />,
      onSelect: () => settings.open("account.profile", "section-profile"),
    },
    { type: "separator" },
    { type: "heading", label: "Switch organization" },
    ...orgs.map((o): MenuItem => ({
      type: "link",
      href: orgHref(o.slug, ""),
      label: o.name,
      detail: `${o.governance === "personal" ? "Personal · only you" : ROLE_LABELS[data.memberships.find((m) => m.orgId === o.id && m.userId === data.currentUserId)!.role]}${o.isNew ? " · new" : ""}${orgStatusNote(o.status)}`,
      current: o.slug === ctx.slug,
    })),
    {
      type: "link",
      href: `/auth/create-organization?return=${encodeURIComponent(`/${ctx.slug}`)}`,
      label: "Create organization",
    },
    { type: "separator" },
    {
      type: "action",
      label: "Settings",
      icon: <Settings size={16} />,
      onSelect: () => settings.open(""),
    },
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
    <div className="sidebar-footer">
      <MenuButton
        menuLabel="Account"
        items={items}
        className="account-area has-tip"
        placement="above"
        tip={`${me.name} · ${ctx.org?.name ?? ""}`}
      >
        <Avatar name={me.name} size="sm" />
        <span className="af-sr-only">Account menu: </span>
        <span className="rail-sr min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium">{me.name}</span>
          <span className="block truncate account-org">
            {ctx.org?.name ?? "No organization"} · {ROLE_LABELS[ctx.role]}
          </span>
        </span>
        <ChevronsUpDown size={15} aria-hidden="true" className="rail-hide subtle flex-none" />
      </MenuButton>
    </div>
  );
}

export function SidebarBody({
  currentEntry,
  currentHref,
  drawer,
  band,
  drawerOpen,
  onOpenDrawer,
  onCloseDrawer,
  onNavigate,
  onSearch,
  toggleRef,
}: {
  currentEntry: EntryDef | null;
  currentHref: string;
  drawer?: boolean;
  band: ViewportBand;
  drawerOpen: boolean;
  onOpenDrawer: () => void;
  onCloseDrawer?: () => void;
  onNavigate?: () => void;
  onSearch: () => void;
  toggleRef?: Ref<HTMLButtonElement>;
}) {
  const ctx = useOrgContext();
  const { ui } = usePreviewState();
  const orgId = ctx.org?.id ?? "";
  const pinnedRefs = ui.pins[orgId] ?? [];
  const pinned = pinnedRefs
    .map((r) => resolve(r, ctx))
    .filter((x): x is ResolvedItem => x !== null);
  const recent = (ui.recents[orgId] ?? [])
    .filter((r) => !pinnedRefs.includes(r))
    .map((r) => resolve(r, ctx))
    .filter((x): x is ResolvedItem => x !== null);
  const entry = (id: string) => ENTRIES.find((e) => e.id === id)!;
  const onHome = currentEntry?.id === "home";
  const suffix = drawer ? "drawer" : "side";

  return (
    <>
      <div className="sidebar-header">
        <Link
          href={ctx.href("")}
          className="brand-link has-tip"
          data-tip="Home"
          aria-label="AgentForge home"
          aria-current={onHome ? "page" : undefined}
          onClick={onNavigate}
        >
          <Mark size={26} />
          <span className="brand-name rail-hide">AgentForge</span>
        </Link>
        {drawer ? (
          band === "tablet" ? (
            <button
              type="button"
              className="icon-button sidebar-toggle"
              aria-label="Collapse sidebar"
              aria-expanded="true"
              aria-controls={DRAWER_ID}
              onClick={onCloseDrawer}
            >
              <PanelLeftClose size={18} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="icon-button"
              aria-label="Close navigation menu"
              onClick={onCloseDrawer}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )
        ) : (
          <SidebarToggle
            band={band}
            drawerOpen={drawerOpen}
            onOpenDrawer={onOpenDrawer}
            buttonRef={toggleRef}
          />
        )}
      </div>
      <nav aria-label="Primary" className="sidebar-primary">
        <ul className="nav-list">
          <NavItem
            href={ctx.href("tasks/new")}
            label="New task"
            primary
            icon={<SquarePen size={20} aria-hidden="true" className="flex-none" />}
            current={currentEntry?.id === "new-task"}
            onNavigate={onNavigate}
          />
          <li>
            <button
              type="button"
              className="nav-link has-tip"
              data-tip="Search (⌘K)"
              onClick={onSearch}
              aria-keyshortcuts="Meta+K Control+K"
            >
              <Search size={20} aria-hidden="true" className="flex-none" />
              <span className="nav-label flex-1 text-left">Search</span>
              <kbd className="rail-hide kbd" aria-hidden="true">
                ⌘K
              </kbd>
            </button>
          </li>
          <NavItem
            href={ctx.href(entry("projects").path)}
            label="Projects"
            icon={<FolderKanban size={20} aria-hidden="true" className="flex-none" />}
            current={currentEntry?.id === "projects"}
            onNavigate={onNavigate}
          />
          <NavItem
            href={ctx.href(entry("agents").path)}
            label="Agents"
            icon={<Bot size={20} aria-hidden="true" className="flex-none" />}
            current={currentEntry?.id === "agents"}
            onNavigate={onNavigate}
          />
          <NavItem
            href={ctx.href(entry("plugins").path)}
            label="Plugins"
            icon={<Puzzle size={20} aria-hidden="true" className="flex-none" />}
            current={currentEntry?.id === "plugins"}
            onNavigate={onNavigate}
          />
          <MoreButton currentEntry={currentEntry} onNavigate={onNavigate} />
        </ul>
      </nav>
      <div className="sidebar-scroll rail-hide">
        <ProjectList id={`projects-${suffix}`} currentHref={currentHref} onNavigate={onNavigate} />
        <ItemList
          id={`pinned-${suffix}`}
          title="Pinned"
          items={pinned}
          pinned
          currentHref={currentHref}
          onNavigate={onNavigate}
        />
        <ItemList
          id={`recent-${suffix}`}
          title="Recent"
          items={recent}
          pinned={false}
          currentHref={currentHref}
          onNavigate={onNavigate}
        />
      </div>
      <AccountArea />
    </>
  );
}
