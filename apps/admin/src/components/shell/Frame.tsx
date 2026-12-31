"use client";

import {
  Activity,
  BookLock,
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCheck,
  Coins,
  Cpu,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  ScrollText,
  ServerCog,
  Shield,
  SlidersHorizontal,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Avatar } from "@agentforge/ui/react";
import { NAV_GROUPS } from "@/domain/navigation";
import { panel, panelForPath, panelVisible, type PanelId } from "@/domain/panels";
import type { RoleId } from "@/domain/roles";
import { useModalFocusWrap } from "@/lib/focus-wrap";
import { setPref, usePrefs } from "@/lib/prefs";
import { messages } from "@/messages/en";
import { Tooltip } from "../ui/Tooltip";
import { Mark } from "./Logo";
import { Popover } from "./Popover";

const ICONS: Record<PanelId, LucideIcon> = {
  overview: LayoutDashboard,
  approvals: ClipboardCheck,
  staff: Users,
  organizations: Building2,
  configuration: SlidersHorizontal,
  audit: ScrollText,
  access: KeyRound,
  recovery: BookLock,
  infrastructure: ServerCog,
  security: Shield,
  ai_operations: Cpu,
  releases: Rocket,
  support: LifeBuoy,
  finance: Coins,
  walkthroughs: Activity,
};

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => matchMedia(query).matches,
    () => true,
  );
}

function isCurrent(id: PanelId, pathname: string) {
  const href = panel(id).href;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/* Sidebar navigation ------------------------------------------------------------------------ */

function SidebarNav({
  roles,
  counts,
  hidden,
  also,
  pathname,
  collapsed,
  onNavigate,
}: {
  roles: readonly RoleId[];
  counts: Partial<Record<PanelId, number>>;
  hidden: readonly PanelId[];
  also: readonly PanelId[];
  pathname: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const prefs = usePrefs();
  const closed = prefs["ui.sidebar.closedGroups"];
  return (
    <nav className="side-nav" aria-label={messages.nav.label}>
      {NAV_GROUPS.map((g) => {
        const items = g.items.filter(
          (id) => !hidden.includes(id) && (panelVisible(roles, id) || also.includes(id)),
        );
        if (!items.length) return null;
        const isClosed = !collapsed && g.label !== null && closed.includes(g.id);
        const shown = isClosed ? items.filter((id) => isCurrent(id, pathname)) : items;
        const listId = `nav-group-${g.id}`;
        return (
          <div key={g.id} className="nav-group" data-group={g.id}>
            {g.label && !collapsed ? (
              <button
                type="button"
                className="nav-group-toggle"
                aria-expanded={!isClosed}
                aria-controls={listId}
                onClick={() =>
                  setPref(
                    "ui.sidebar.closedGroups",
                    isClosed ? closed.filter((x) => x !== g.id) : [...closed, g.id],
                  )
                }
              >
                <span>{g.label}</span>
                <ChevronDown size={12} aria-hidden="true" className="nav-group-chevron" />
              </button>
            ) : g.label && collapsed ? (
              <span className="nav-divider" aria-hidden="true" />
            ) : null}
            <ul className="nav-list" id={listId} aria-label={g.label ?? "Home"}>
              {shown.map((id) => {
                const p = panel(id);
                const Icon = ICONS[id];
                const count = counts[id];
                const link = (
                  <Link
                    href={p.href}
                    className="nav-link"
                    aria-current={isCurrent(id, pathname) ? "page" : undefined}
                    onClick={onNavigate}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span className="nav-label">{p.label}</span>
                    {count ? (
                      <span className="nav-count" aria-label={`${count} waiting`}>
                        {count}
                      </span>
                    ) : null}
                  </Link>
                );
                return (
                  <li key={id}>
                    <Tooltip
                      label={count ? `${p.label} · ${count} waiting` : p.label}
                      disabled={!collapsed}
                    >
                      {link}
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/* Breadcrumbs -------------------------------------------------------------------------------- */

function crumbs(pathname: string): { label: string; href?: string; mono?: boolean }[] {
  const p = panelForPath(pathname);
  if (!p || p.href === "/") return [{ label: "Overview" }];
  const rest = pathname.slice(p.href.length).split("/").filter(Boolean);
  if (!rest.length) return [{ label: p.label }];
  const last = decodeURIComponent(rest[rest.length - 1]!);
  return [
    { label: p.label, href: p.href },
    pathname === "/approvals/reviews" ? { label: "Reviews" } : { label: last, mono: true },
  ];
}

/* Frame -------------------------------------------------------------------------------------- */

const NO_COUNTS: Partial<Record<PanelId, number>> = {};
const NO_PANELS: readonly PanelId[] = [];

/**
 * The console's frame: environment band, sidebar, drawer, breadcrumbs and the account button. The
 * fixture preview (Shell) and the live console (LiveShell) both draw their pages in it. It holds no
 * data of its own and imports nothing of the preview; what differs comes in as props.
 */
export function Frame({
  band,
  roles,
  counts = NO_COUNTS,
  hidden = NO_PANELS,
  also = NO_PANELS,
  account,
  topbar,
  children,
}: {
  /** What follows "Staff environment" in the band. */
  band: string;
  /** Which panels the sidebar lists (panelVisible). Display only: the server decides every request. */
  roles: readonly RoleId[];
  counts?: Partial<Record<PanelId, number>>;
  /** Panels this console has no page for. */
  hidden?: readonly PanelId[];
  /** Panels listed although none of the roles is on their rows. */
  also?: readonly PanelId[];
  account: { name: string; detail: string; menu: (close: () => void) => ReactNode };
  /** Controls in the top bar, before the account button. */
  topbar?: ReactNode;
  children: ReactNode;
}) {
  useModalFocusWrap();
  const pathname = usePathname();
  const prefs = usePrefs();
  const desktop = useMedia("(min-width: 1024px)");
  const tablet = useMedia("(min-width: 768px)");
  const drawer = useRef<HTMLDialogElement>(null);
  const collapsed = desktop ? prefs["ui.sidebar.collapsed"] : true;

  const toggleSidebar = useCallback(() => {
    if (desktop) setPref("ui.sidebar.collapsed", !prefs["ui.sidebar.collapsed"]);
    else drawer.current?.showModal();
  }, [desktop, prefs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
      if (typing || e.metaKey || e.ctrlKey || e.altKey || e.key !== "[") return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      toggleSidebar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);

  const closeDrawer = () => drawer.current?.close();
  const trail = crumbs(pathname);

  const brand = (opts: { inDrawer?: boolean }) => (
    <div className="side-head">
      <Link href="/" className="brand-link" onClick={opts.inDrawer ? closeDrawer : undefined}>
        <Mark size={22} />
        <span className="brand-name nav-label">
          <b>AgentForge</b> <small>Staff console</small>
        </span>
        <span className="af-sr-only">, overview</span>
      </Link>
      {opts.inDrawer ? (
        <button
          type="button"
          className="icon-button"
          aria-label={messages.nav.closeMenu}
          onClick={closeDrawer}
        >
          <X size={16} aria-hidden="true" />
        </button>
      ) : desktop ? (
        <Tooltip
          label={collapsed ? `${messages.nav.expand} ( [ )` : `${messages.nav.collapse} ( [ )`}
          side={collapsed ? "right" : "bottom"}
        >
          <button
            type="button"
            className="icon-button side-toggle"
            aria-label={collapsed ? messages.nav.expand : messages.nav.collapse}
            aria-pressed={collapsed}
            onClick={toggleSidebar}
          >
            {collapsed ? (
              <PanelLeftOpen size={16} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={16} aria-hidden="true" />
            )}
          </button>
        </Tooltip>
      ) : null}
    </div>
  );

  const accountButton = (placement: "above" | "below", compact: boolean) => (
    <Popover
      label={`Account: ${account.name}, ${account.detail}`}
      panelLabel="Account"
      triggerClassName={compact ? "avatar-button" : "account-button"}
      placement={placement}
      align={placement === "above" ? "left" : "right"}
      fixed
      trigger={
        compact ? (
          <Avatar name={account.name} size="sm" />
        ) : (
          <>
            <Avatar name={account.name} size="sm" />
            <span className="account-text nav-label">
              <span className="truncate font-medium">{account.name}</span>
              <span className="truncate menu-sub">{account.detail}</span>
            </span>
            <ChevronsUpDown size={14} aria-hidden="true" className="nav-label subtle" />
          </>
        )
      }
    >
      {account.menu}
    </Popover>
  );

  return (
    <>
      <a href="#main" className="skip-link">
        {messages.nav.skip}
      </a>
      <div className="env-band" role="note" aria-label="Environment">
        <Shield size={12} aria-hidden="true" />
        <strong>{messages.env.label}</strong>
        <span className="env-sep" aria-hidden="true" />
        <span className="env-detail">{band}</span>
      </div>
      <div className="app-shell" data-collapsed={collapsed ? "true" : "false"}>
        {tablet ? (
          <aside className="app-sidebar" aria-label="Sidebar">
            {brand({})}
            <div className="side-scroll">
              <SidebarNav
                roles={roles}
                counts={counts}
                hidden={hidden}
                also={also}
                pathname={pathname}
                collapsed={collapsed}
              />
            </div>
            <div className="side-foot">{accountButton("above", collapsed)}</div>
          </aside>
        ) : null}

        <dialog
          ref={drawer}
          className="app-drawer"
          aria-label="Navigation"
          onClick={(e) => e.target === e.currentTarget && closeDrawer()}
        >
          {brand({ inDrawer: true })}
          <div className="side-scroll">
            <SidebarNav
              roles={roles}
              counts={counts}
              hidden={hidden}
              also={also}
              pathname={pathname}
              collapsed={false}
              onNavigate={closeDrawer}
            />
          </div>
        </dialog>

        <div className="app-main">
          <header className="app-topbar">
            {!desktop ? (
              <button
                type="button"
                className="icon-button"
                aria-label={messages.nav.openMenu}
                onClick={toggleSidebar}
              >
                <Menu size={18} aria-hidden="true" />
              </button>
            ) : null}
            <nav aria-label="Breadcrumb" className="crumb-nav">
              <ol className="breadcrumbs">
                <li className="crumb-root">
                  <Link href="/">Staff console</Link>
                </li>
                {trail.map((c, i) => (
                  <li key={`${c.label}-${i}`}>
                    <ChevronRight size={13} aria-hidden="true" className="crumb-sep" />
                    {c.href ? (
                      <Link href={c.href}>{c.label}</Link>
                    ) : (
                      <span aria-current="page" className={c.mono ? "mono" : undefined}>
                        {c.label}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </nav>
            <span className="topbar-spacer" />
            {topbar}
            {!tablet ? accountButton("below", true) : null}
          </header>
          <main id="main" className="app-content" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
