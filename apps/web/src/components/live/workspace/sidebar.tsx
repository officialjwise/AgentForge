"use client";

import {
  Activity,
  ChevronRight,
  ChevronsUpDown,
  FolderKanban,
  LogOut,
  Plus,
  SearchCheck,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Avatar } from "@agentforge/ui/react";
import { listMyOrganizations, type Membership } from "@/api/account";
import { apiClient } from "@/api/client";
import { listProjects } from "@/api/projects";
import type { SidebarPlacement } from "@/components/shell/ShellFrame";
import { NavItem, SidebarHeader } from "@/components/shell/sidebar-parts";
import { useSettingsNav } from "@/components/settings/settings-context";
import { MenuButton, type MenuItem } from "@/components/workspace/Menu";
import { allows } from "@/lib/live-sections";
import { isReservedOrgSlug } from "@/lib/org-address";
import { orgStatusNote } from "@/lib/org-status";
import { ORG_ROLE_LABELS } from "@/lib/roles";
import { useLiveSession, useRead } from "../settings/shared";
import { signedInName } from "../signed-in";

/**
 * The live workspace's sidebar: Projects, Investigations for those who may read or open a case or
 * read an old one, Recent activity for those who may read the audit trail, the organization's active
 * projects, and the account menu.
 * Pages that no service provides yet (tasks, agents, plugins and the rest) are not linked here; they
 * arrive with their phases. Search is not drawn until there is something to search.
 */

/** How many active projects the sidebar lists. */
export const SIDEBAR_PROJECTS = 6;

/**
 * Any of these leads to Investigations. An owner may open a case without being able to read one, and
 * would otherwise have no way to the page.
 */
const INVESTIGATIONS_FOR = ["case.read", "case.create", "case.handover.read"];

export function LiveSidebar({
  membership: m,
  placement,
  pathname,
  projectsRead,
  onSignOut,
  signingOut,
}: {
  membership: Membership;
  placement: SidebarPlacement;
  pathname: string;
  /** Changes when the projects changed, so the list is read again. */
  projectsRead: number;
  onSignOut: () => void;
  signingOut: boolean;
}) {
  const home = `/${m.slug}`;
  const projects = `${home}/projects`;
  const activity = `${home}/activity`;
  const cases = `${home}/investigations`;
  const suffix = placement.drawer ? "drawer" : "side";
  return (
    <>
      <SidebarHeader
        homeHref={home}
        onHome={pathname === home}
        drawer={placement.drawer}
        band={placement.band}
        drawerOpen={placement.drawerOpen}
        onOpenDrawer={placement.onOpenDrawer}
        onCloseDrawer={placement.onCloseDrawer}
        onNavigate={placement.onNavigate}
        toggleRef={placement.toggleRef}
      />
      <nav aria-label="Primary" className="sidebar-primary">
        <ul className="nav-list">
          <NavItem
            href={projects}
            label="Projects"
            icon={<FolderKanban size={20} aria-hidden="true" className="flex-none" />}
            current={pathname === projects || pathname.startsWith(`${projects}/`)}
            onNavigate={placement.onNavigate}
          />
          {INVESTIGATIONS_FOR.some((action) => allows(m, action)) ? (
            <NavItem
              href={cases}
              label="Investigations"
              icon={<SearchCheck size={20} aria-hidden="true" className="flex-none" />}
              current={pathname === cases || pathname.startsWith(`${cases}/`)}
              onNavigate={placement.onNavigate}
            />
          ) : null}
          {allows(m, "audit.read") ? (
            <NavItem
              href={activity}
              label="Recent activity"
              icon={<Activity size={20} aria-hidden="true" className="flex-none" />}
              current={pathname === activity}
              onNavigate={placement.onNavigate}
            />
          ) : null}
        </ul>
      </nav>
      <div className="sidebar-scroll rail-hide">
        <ProjectList
          key={projectsRead}
          id={`projects-${suffix}`}
          membership={m}
          pathname={pathname}
          onNavigate={placement.onNavigate}
        />
      </div>
      <AccountArea membership={m} onSignOut={onSignOut} signingOut={signingOut} />
    </>
  );
}

/** A stable colour slot (0-5) for a project chip, from its address. The preview's rule. */
export function projectHue(slug: string): number {
  let h = 0;
  for (const c of slug) h = (h * 31 + c.charCodeAt(0)) % 997;
  return h % 6;
}

function ProjectList({
  id,
  membership: m,
  pathname,
  onNavigate,
}: {
  id: string;
  membership: Membership;
  pathname: string;
  onNavigate?: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [read] = useRead(() =>
    listProjects(apiClient(), m.id, { status: "active", limit: SIDEBAR_PROJECTS }),
  );
  const listId = `${id}-list`;
  const rows = read.state === "done" ? read.data.data : [];
  // The count is shown only when the list is the whole of it.
  const complete = read.state === "done" && read.data.nextCursor === null;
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
          {complete ? <span className="side-list-count">{rows.length}</span> : null}
        </button>
      </h2>
      <ul id={listId} className="side-items" hidden={!open}>
        {read.state === "loading" ? (
          <li className="side-empty" role="status">
            Loading projects…
          </li>
        ) : read.state === "failed" ? (
          <li className="side-empty">The projects couldn’t be read.</li>
        ) : rows.length === 0 ? (
          <li className="side-empty">
            {allows(m, "project.create") ? (
              <Link href={`/${m.slug}/projects/new`} className="side-link" onClick={onNavigate}>
                <Plus size={16} aria-hidden="true" className="flex-none subtle" />
                <span className="truncate">Create a project</span>
              </Link>
            ) : (
              "No projects yet."
            )}
          </li>
        ) : (
          rows.map((p) => {
            const href = `/${m.slug}/projects/${p.slug}`;
            return (
              <li key={p.id} className="side-item">
                <Link
                  href={href}
                  className="side-link"
                  aria-current={href === pathname ? "page" : undefined}
                  onClick={onNavigate}
                >
                  <span
                    className="side-project-chip"
                    aria-hidden="true"
                    data-hue={projectHue(p.slug)}
                  >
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

/** How many of the person's organizations the account menu offers to switch to. */
export const MENU_ORGANIZATIONS = 20;

function AccountArea({
  membership: m,
  onSignOut,
  signingOut,
}: {
  membership: Membership;
  onSignOut: () => void;
  signingOut: boolean;
}) {
  const session = useLiveSession();
  const settings = useSettingsNav();
  const [orgs] = useRead(() => listMyOrganizations(apiClient(), null, MENU_ORGANIZATIONS));
  const name = signedInName(session);
  const roleOf = (o: Membership) =>
    o.governance === "personal" ? "Personal · only you" : ORG_ROLE_LABELS[o.role];
  // An organization at an address the app uses itself can't open here, so the menu leaves it out;
  // the page for choosing one lists it with a note.
  const others: MenuItem[] =
    orgs.state === "done"
      ? orgs.data.data
          .filter((o) => !isReservedOrgSlug(o.slug))
          .map((o): MenuItem => ({
            type: "link",
            href: `/${o.slug}`,
            label: o.name,
            detail: `${roleOf(o)}${orgStatusNote(o.status)}`,
            current: o.id === m.id,
          }))
      : [{ type: "link", href: "/auth/select-organization", label: "Your organizations" }];
  const items: MenuItem[] = [
    {
      type: "action",
      label: name,
      detail: session.user.email ?? undefined,
      icon: <Avatar name={name} size="sm" />,
      onSelect: () => settings.open("account.profile", "section-profile"),
    },
    { type: "separator" },
    { type: "heading", label: "Switch organization" },
    ...others,
    {
      type: "link",
      href: `/auth/create-organization?return=${encodeURIComponent(`/${m.slug}`)}`,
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
      label: signingOut ? "Signing out…" : "Sign out",
      danger: true,
      icon: <LogOut size={16} />,
      onSelect: onSignOut,
    },
  ];
  return (
    <div className="sidebar-footer">
      <MenuButton
        menuLabel="Account"
        items={items}
        className="account-area has-tip"
        placement="above"
        tip={`${name} · ${m.name}`}
      >
        <Avatar name={name} size="sm" />
        <span className="af-sr-only">Account menu: </span>
        <span className="rail-sr min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block truncate account-org">
            {m.name} · {roleOf(m)}
          </span>
        </span>
        <ChevronsUpDown size={15} aria-hidden="true" className="rail-hide subtle flex-none" />
      </MenuButton>
    </div>
  );
}
