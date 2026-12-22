"use client";

import {
  Activity,
  Bell,
  BookLock,
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCheck,
  Coins,
  Cpu,
  FlaskConical,
  KeyRound,
  Keyboard,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Rocket,
  ScrollText,
  Search,
  ServerCog,
  Settings,
  Shield,
  SlidersHorizontal,
  Sun,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Avatar } from "@agentforge/ui/react";
import { NAV_GROUPS } from "@/domain/navigation";
import { panel, panelForPath, panelVisible, type PanelId } from "@/domain/panels";
import { ROLES } from "@/domain/roles";
import { useModalFocusWrap } from "@/lib/focus-wrap";
import { NOTIFY_CATEGORIES, setPref, usePrefs } from "@/lib/prefs";
import { messages } from "@/messages/en";
import {
  actionQueue,
  actions,
  actorOf,
  notifications,
  PERSONAS,
  type PreviewState,
} from "@/preview/runtime";
import { Toaster, toast } from "../ui/Toaster";
import { Tooltip } from "../ui/Tooltip";
import { CommandPalette } from "./CommandPalette";
import { Mark } from "./Logo";
import { Popover } from "./Popover";
import { SettingsDialog } from "./SettingsDialog";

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

const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function navCounts(s: PreviewState): Partial<Record<PanelId, number>> {
  const q = actionQueue(s);
  return {
    approvals: q.filter((i) => i.id.startsWith("apr-")).length,
    support: q.filter((i) => i.id.startsWith("tkt-") || i.id.startsWith("cns-")).length,
    infrastructure: q.filter((i) => i.id.startsWith("inc-")).length,
    security: q.filter((i) => i.id.startsWith("sec-")).length,
  };
}

function isCurrent(id: PanelId, pathname: string) {
  const href = panel(id).href;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/* Sidebar navigation ------------------------------------------------------------------------ */

function SidebarNav({
  s,
  pathname,
  collapsed,
  onNavigate,
}: {
  s: PreviewState;
  pathname: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const me = actorOf(s);
  const prefs = usePrefs();
  const counts = navCounts(s);
  const closed = prefs["ui.sidebar.closedGroups"];
  return (
    <nav className="side-nav" aria-label={messages.nav.label}>
      {NAV_GROUPS.map((g) => {
        const items = g.items.filter((id) => panelVisible(me.roles, id));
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

/* Menus ------------------------------------------------------------------------------------- */

function AccountMenu({
  s,
  close,
  openSettings,
}: {
  s: PreviewState;
  close: () => void;
  openSettings: (section?: "profile" | "shortcuts") => void;
}) {
  const me = actorOf(s);
  const prefs = usePrefs();
  const light = prefs["ui.theme"] === "light";
  return (
    <div role="menu" aria-label="Account">
      <div className="account-head">
        <Avatar name={me.name} />
        <div className="min-w-0">
          <p className="font-medium truncate">{me.name}</p>
          <p className="menu-sub truncate">{me.roles.map((r) => ROLES[r].label).join(", ")}</p>
        </div>
      </div>
      <div className="menu-sep" />
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        data-menu-item
        onClick={() => {
          close();
          openSettings("profile");
        }}
      >
        <Settings size={15} aria-hidden="true" /> Personal settings
      </button>
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        data-menu-item
        onClick={() => setPref("ui.theme", light ? "dark" : "light")}
      >
        {light ? <Moon size={15} aria-hidden="true" /> : <Sun size={15} aria-hidden="true" />}{" "}
        {light ? "Dark theme" : "Light theme"}
      </button>
      <button
        type="button"
        role="menuitem"
        className="menu-item"
        data-menu-item
        onClick={() => {
          close();
          openSettings("shortcuts");
        }}
      >
        <Keyboard size={15} aria-hidden="true" /> Keyboard shortcuts
      </button>
      <Link
        href="/walkthroughs"
        role="menuitem"
        className="menu-item"
        data-menu-item
        onClick={close}
      >
        <Activity size={15} aria-hidden="true" /> Sign-in and session flows
      </Link>
      <div className="menu-sep" />
      <Link
        href="/auth/signed-out"
        role="menuitem"
        className="menu-item"
        data-menu-item
        onClick={close}
      >
        <LogOut size={15} aria-hidden="true" /> Sign out
      </Link>
    </div>
  );
}

function NotificationsMenu({ s, close }: { s: PreviewState; close: () => void }) {
  const router = useRouter();
  const prefs = usePrefs();
  const muted = NOTIFY_CATEGORIES.filter((c) => prefs["notify.muted"].includes(c.id)).flatMap(
    (c) => [...c.prefix],
  );
  const items = notifications(s).filter((n) => !muted.some((p) => n.id.startsWith(p)));
  return (
    <>
      <div className="popover-head">
        <p className="popover-title">Notifications</p>
        {items.some((i) => !i.read) ? (
          <button
            type="button"
            className="link-button"
            data-menu-item
            onClick={() => actions.markNotificationsRead(items.map((i) => i.id))}
          >
            Mark all read
          </button>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className="popover-empty">Nothing needs your attention.</p>
      ) : (
        <ul className="notif-list" aria-label="Notifications">
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className="menu-item"
                data-menu-item
                data-unread={n.read ? undefined : "true"}
                onClick={() => {
                  actions.markNotificationsRead([n.id]);
                  close();
                  router.push(n.href);
                }}
              >
                <span className="prio" data-tone={n.tone} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-medium">
                    {n.read ? null : <span className="af-sr-only">Unread: </span>}
                    {n.title}
                  </span>
                  <span className="menu-sub">{n.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const DATA_STATES = ["populated", "loading", "empty", "error", "stale", "unavailable"] as const;

/** Preview-only tools. This component, the persona list and the fixtures are absent from integrated builds. */
function PreviewTools({
  s,
  close,
  pathname,
}: {
  s: PreviewState;
  close: () => void;
  pathname: string;
}) {
  return (
    <div className="preview-tools">
      <p className="popover-title">Preview tools</p>
      <p className="preview-note">{messages.preview.personaHint}</p>
      <div role="menu" aria-label="Preview persona">
        {PERSONAS.map((p) => {
          const principal = s.staff.find((x) => x.id === p.principalId);
          return (
            <button
              key={p.role}
              type="button"
              role="menuitemradio"
              aria-checked={s.personaRole === p.role}
              className="menu-item persona-item"
              data-menu-item
              onClick={() => {
                actions.setPersona(p.role);
                toast({
                  tone: "info",
                  title: `Persona: ${ROLES[p.role].label}`,
                  body: `${principal?.name ?? ""} (synthetic). No authority is granted.`,
                });
                close();
              }}
            >
              <Avatar name={principal?.name ?? ROLES[p.role].label} size="sm" />
              <span className="min-w-0">
                <span className="block font-medium">{ROLES[p.role].label}</span>
                <span className="menu-sub truncate">
                  {principal?.name} · {p.primaryTask}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="menu-sep" />
      <fieldset className="preview-field">
        <legend className="popover-title">{messages.preview.pool}</legend>
        {(
          [
            ["dual", "Several eligible approvers"],
            ["single_operator", "One administrator (single-operator mode)"],
          ] as const
        ).map(([v, l]) => (
          <label key={v} className="menu-check">
            <input
              type="radio"
              name="approver-pool"
              data-menu-item
              checked={s.pool === v}
              onChange={() => actions.setApproverPool(v)}
            />
            {l}
          </label>
        ))}
      </fieldset>
      <div className="menu-sep" />
      <p className="popover-title">Data state on this page</p>
      <div className="state-links">
        {DATA_STATES.map((st) => (
          <Link
            key={st}
            href={st === "populated" ? pathname : `${pathname}?state=${st}`}
            className="state-link"
            data-menu-item
            onClick={close}
          >
            {st}
          </Link>
        ))}
      </div>
      <div className="menu-sep" />
      <button
        type="button"
        className="menu-item"
        data-menu-item
        onClick={() => {
          actions.resetPreview();
          toast({
            tone: "info",
            title: "Preview data reset",
            body: "Synthetic records restored to the fixture snapshot.",
          });
          close();
        }}
      >
        <RotateCcw size={15} aria-hidden="true" /> {messages.preview.reset}
      </button>
    </div>
  );
}

/* Breadcrumbs -------------------------------------------------------------------------------- */

function crumbs(pathname: string): { label: string; href?: string; mono?: boolean }[] {
  const p = panelForPath(pathname);
  if (!p || p.href === "/") return [{ label: "Overview" }];
  const rest = pathname.slice(p.href.length).split("/").filter(Boolean);
  if (!rest.length) return [{ label: p.label }];
  return [
    { label: p.label, href: p.href },
    { label: decodeURIComponent(rest[rest.length - 1]!), mono: true },
  ];
}

/* Shell -------------------------------------------------------------------------------------- */

export function Shell({ state, children }: { state: PreviewState; children: ReactNode }) {
  useModalFocusWrap();
  const pathname = usePathname();
  const prefs = usePrefs();
  const desktop = useMedia("(min-width: 1024px)");
  const tablet = useMedia("(min-width: 768px)");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settings, setSettings] = useState<{ open: boolean; section: "profile" | "shortcuts" }>({
    open: false,
    section: "profile",
  });
  const drawer = useRef<HTMLDialogElement>(null);
  const me = actorOf(state);
  const persona = ROLES[state.personaRole];
  const collapsed = desktop ? prefs["ui.sidebar.collapsed"] : true;
  const mod = isMac() ? "⌘" : "Ctrl";
  const unread = notifications(state).filter(
    (n) =>
      !n.read &&
      !NOTIFY_CATEGORIES.filter((c) => prefs["notify.muted"].includes(c.id)).some((c) =>
        c.prefix.some((p) => n.id.startsWith(p)),
      ),
  ).length;

  const openSettings = useCallback(
    (section: "profile" | "shortcuts" = "profile") => setSettings({ open: true, section }),
    [],
  );
  const toggleSidebar = useCallback(() => {
    if (desktop) setPref("ui.sidebar.collapsed", !prefs["ui.sidebar.collapsed"]);
    else drawer.current?.showModal();
  }, [desktop, prefs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (mod && e.key === ",") {
        e.preventDefault();
        openSettings("profile");
      } else if (!typing && !mod && !e.altKey && e.key === "[") {
        if (document.querySelector("dialog[open]")) return;
        e.preventDefault();
        toggleSidebar();
      } else if (!typing && e.key === "?") {
        if (document.querySelector("dialog[open]")) return;
        e.preventDefault();
        openSettings("shortcuts");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSettings, toggleSidebar]);

  const closeDrawer = () => drawer.current?.close();
  const trail = crumbs(pathname);

  const brand = (opts: { inDrawer?: boolean }) => (
    <div className="side-head">
      <Link
        href="/"
        className="brand-link"
        aria-label="AgentForge staff console, overview"
        onClick={opts.inDrawer ? closeDrawer : undefined}
      >
        <Mark size={22} />
        <span className="brand-name nav-label">
          <b>AgentForge</b>
          <small>Staff console</small>
        </span>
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
      label={`Account: ${me.name}, ${persona.label}`}
      panelLabel="Account"
      triggerClassName={compact ? "avatar-button" : "account-button"}
      placement={placement}
      align={placement === "above" ? "left" : "right"}
      fixed
      trigger={
        compact ? (
          <Avatar name={me.name} size="sm" />
        ) : (
          <>
            <Avatar name={me.name} size="sm" />
            <span className="account-text nav-label">
              <span className="truncate font-medium">{me.name}</span>
              <span className="truncate menu-sub">{persona.label}</span>
            </span>
            <ChevronsUpDown size={14} aria-hidden="true" className="nav-label subtle" />
          </>
        )
      }
    >
      {(close) => <AccountMenu s={state} close={close} openSettings={openSettings} />}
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
        <span className="env-detail">{messages.env.preview}</span>
      </div>
      <div className="app-shell" data-collapsed={collapsed ? "true" : "false"}>
        {tablet ? (
          <aside className="app-sidebar" aria-label="Sidebar">
            {brand({})}
            <div className="side-scroll">
              <SidebarNav s={state} pathname={pathname} collapsed={collapsed} />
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
            <SidebarNav s={state} pathname={pathname} collapsed={false} onNavigate={closeDrawer} />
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
            <button
              type="button"
              className="search-trigger"
              onClick={() => setPaletteOpen(true)}
              aria-label={`Search (${mod} K)`}
              aria-keyshortcuts={isMac() ? "Meta+K" : "Control+K"}
            >
              <Search size={14} aria-hidden="true" />
              <span className="search-label">Search…</span>
              <kbd>{mod} K</kbd>
            </button>
            <Popover
              label={`Preview tools. Persona: ${persona.label}`}
              panelLabel="Preview tools"
              triggerClassName="preview-chip"
              fixed
              trigger={
                <>
                  <FlaskConical size={13} aria-hidden="true" />
                  <span className="preview-chip-text">{persona.short}</span>
                  <ChevronDown size={12} aria-hidden="true" />
                </>
              }
              panelClassName="popover-wide"
            >
              {(close) => <PreviewTools s={state} close={close} pathname={pathname} />}
            </Popover>
            <Popover
              label={unread ? `Notifications, ${unread} unread` : "Notifications"}
              panelLabel="Notifications"
              triggerClassName="icon-button"
              fixed
              trigger={
                <>
                  <Bell size={17} aria-hidden="true" />
                  {unread ? (
                    <span className="dot" aria-hidden="true">
                      {unread}
                    </span>
                  ) : null}
                </>
              }
            >
              {(close) => <NotificationsMenu s={state} close={close} />}
            </Popover>
            {!tablet ? accountButton("below", true) : null}
          </header>
          <main id="main" className="app-content" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        state={state}
        onOpenSettings={() => openSettings("profile")}
      />
      <SettingsDialog
        open={settings.open}
        initial={settings.section}
        onClose={() => setSettings((x) => ({ ...x, open: false }))}
        state={state}
      />
      <Toaster />
    </>
  );
}
