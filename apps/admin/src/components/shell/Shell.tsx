"use client";

import {
  Activity,
  Bell,
  BookLock,
  Building2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Coins,
  Cpu,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  ScrollText,
  Search,
  ServerCog,
  Shield,
  SlidersHorizontal,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar, Badge, SegmentedControl } from "@agentforge/ui/react";
import { panelForPath, panelVisible, PANELS, type Panel, type PanelId } from "@/domain/panels";
import { ROLES } from "@/domain/roles";
import { setPref, usePrefs } from "@/lib/prefs";
import { messages } from "@/messages/en";
import { actions, actorOf, notifications, PERSONAS, type PreviewState } from "@/preview/runtime";
import { CommandPalette } from "./CommandPalette";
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

const GROUPS: Panel["group"][] = ["Governance", "Operations", "Business", "Session"];

function navCounts(s: PreviewState): Partial<Record<PanelId, number>> {
  const me = actorOf(s);
  const awaiting = s.approvals.filter((a) => a.state === "proposed" && a.proposerId !== me.id).length;
  return { approvals: awaiting, support: s.tickets.filter((t) => t.state === "new").length };
}

function isCurrent(p: Panel, pathname: string) {
  return p.href === "/" ? pathname === "/" : pathname === p.href || pathname.startsWith(`${p.href}/`);
}

function renderNav(s: PreviewState, pathname: string, rail: boolean, onNavigate?: () => void) {
  const me = actorOf(s);
  const counts = navCounts(s);
  return (
    <nav aria-label={messages.nav.label} className="flex flex-col gap-4">
      {GROUPS.map((group) => {
        const items = PANELS.filter((p) => p.group === group && panelVisible(me.roles, p.id));
        if (!items.length) return null;
        const gid = `nav-${group.toLowerCase()}${rail ? "-r" : "-d"}`;
        return (
          <div key={group}>
            <p className="nav-group-label rail-hide" id={gid}>
              {group}
            </p>
            <ul className="nav-list" aria-labelledby={gid}>
              {items.map((p) => {
                const Icon = ICONS[p.id];
                const count = counts[p.id];
                return (
                  <li key={p.id}>
                    <Link href={p.href} className="nav-link" aria-current={isCurrent(p, pathname) ? "page" : undefined} data-tip={p.label} onClick={onNavigate}>
                      <Icon size={18} aria-hidden="true" className="flex-none" />
                      <span className="nav-label">{p.label}</span>
                      {count ? (
                        <span className="nav-count rail-hide">
                          {count}
                          <span className="af-sr-only"> open</span>
                        </span>
                      ) : null}
                    </Link>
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

function renderSidebar(s: PreviewState, pathname: string, opts: { rail: boolean; collapsed: boolean; onNavigate?: () => void; drawer?: boolean }) {
  const me = actorOf(s);
  return (
    <>
      <Link href="/" className="brand-link" onClick={opts.onNavigate} aria-label="AgentForge staff console home">
        <Mark size={26} />
        <span className="brand-name rail-hide">
          <b>{messages.product.name}</b>
          <small>Staff console</small>
        </span>
      </Link>
      <div className="staff-block rail-hide" role="group" aria-label="Staff context">
        <span className="staff-tile" aria-hidden="true">
          <UserCog size={16} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">Platform staff</span>
          <span className="subtle block truncate text-xs">{me.roles.map((r) => ROLES[r].label).join(", ")}</span>
        </span>
      </div>
      {renderNav(s, pathname, opts.rail, opts.onNavigate)}
      <div className="sidebar-footer">
        {!opts.drawer ? (
          <button
            type="button"
            className="nav-link collapse-button"
            aria-pressed={opts.collapsed}
            aria-label={opts.collapsed ? messages.nav.expand : messages.nav.collapse}
            data-tip={opts.collapsed ? messages.nav.expand : messages.nav.collapse}
            onClick={() => setPref("ui.sidebar.collapsed", !opts.collapsed)}
            style={{ border: 0, background: "transparent", font: "inherit", cursor: "pointer", width: "100%" }}
          >
            {opts.collapsed ? <PanelLeftOpen size={18} aria-hidden="true" className="flex-none" /> : <PanelLeftClose size={18} aria-hidden="true" className="flex-none" />}
            <span className="nav-label">{opts.collapsed ? messages.nav.expand : messages.nav.collapse}</span>
          </button>
        ) : null}
      </div>
    </>
  );
}

function crumbs(pathname: string): { label: string; href?: string }[] {
  const p = panelForPath(pathname);
  if (!p || p.id === "overview") return [{ label: "Overview" }];
  const out: { label: string; href?: string }[] = [{ label: p.label, href: p.href }];
  const rest = pathname.slice(p.href.length).split("/").filter(Boolean);
  for (const seg of rest) out.push({ label: decodeURIComponent(seg) });
  return out;
}

function renderPersonaMenu(s: PreviewState, close: () => void) {
  return (
    <>
      <p className="popover-title">{messages.preview.persona}</p>
      <p className="muted" style={{ padding: "0 0.5rem 0.5rem", fontSize: "var(--af-text-xs)" }}>
        {messages.preview.personaHint}
      </p>
      <div role="menu" aria-label="Preview personas">
        {PERSONAS.map((p) => {
          const principal = s.staff.find((x) => x.id === p.principalId);
          return (
            <button
              key={p.role}
              type="button"
              role="menuitemradio"
              aria-checked={s.personaRole === p.role}
              className="menu-item"
              data-menu-item
              onClick={() => {
                actions.setPersona(p.role);
                close();
              }}
            >
              <Avatar name={principal?.name ?? ROLES[p.role].label} size="sm" />
              <span className="min-w-0">
                <span className="block font-medium">{ROLES[p.role].label}</span>
                <span className="menu-sub">
                  {principal?.name} · {p.primaryTask}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function renderNotifications(s: PreviewState, close: () => void, go: (href: string) => void) {
  const items = notifications(s);
  return (
    <>
      <div className="flex items-center justify-between gap-2" style={{ paddingRight: "0.25rem" }}>
        <p className="popover-title">Notifications</p>
        {items.some((i) => !i.read) ? (
          <button type="button" className="af-btn" data-variant="ghost" data-size="sm" data-menu-item onClick={() => actions.markNotificationsRead(items.map((i) => i.id))}>
            Mark all read
          </button>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className="muted" style={{ padding: "0.5rem" }}>
          Nothing needs your attention as this persona.
        </p>
      ) : (
        <ul className="row-list" aria-label="Notifications">
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className="menu-item"
                data-menu-item
                onClick={() => {
                  actions.markNotificationsRead([n.id]);
                  close();
                  go(n.href);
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
                {!n.read ? <Badge tone="accent">new</Badge> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function renderAccount(s: PreviewState, theme: string, density: string, close: () => void) {
  const me = actorOf(s);
  return (
    <>
      <div className="flex items-center gap-3" style={{ padding: "0.5rem" }}>
        <Avatar name={me.name} />
        <div className="min-w-0">
          <p className="font-medium truncate">{me.name}</p>
          <p className="subtle truncate" style={{ fontSize: "var(--af-text-xs)" }}>
            {me.email}
          </p>
        </div>
      </div>
      <div className="chip-list" style={{ padding: "0 0.5rem 0.5rem" }}>
        {me.roles.map((r) => (
          <Badge key={r} tone="accent">
            {ROLES[r].label}
          </Badge>
        ))}
      </div>
      <p className="subtle" style={{ padding: "0 0.5rem", fontSize: "var(--af-text-xs)" }}>
        Preview persona, not a session. Staff realm sign-in arrives with 3C and 3E-4.
      </p>
      <div className="menu-sep" />
      <p className="popover-title">Appearance</p>
      <div className="stack" style={{ gap: "0.5rem", padding: "0 0.5rem 0.5rem" }}>
        <SegmentedControl
          name="theme"
          legend="Theme"
          value={theme as "dark" | "light" | "system"}
          options={[
            { value: "dark", label: "Dark" },
            { value: "light", label: "Light" },
            { value: "system", label: "System" },
          ]}
          onChange={(v) => setPref("ui.theme", v)}
        />
        <SegmentedControl
          name="density"
          legend="Density"
          value={density as "comfortable" | "compact"}
          options={[
            { value: "comfortable", label: "Comfortable" },
            { value: "compact", label: "Compact" },
          ]}
          onChange={(v) => setPref("ui.density", v)}
        />
      </div>
      <div className="menu-sep" />
      <Link href="/walkthroughs/step-up" className="menu-item" data-menu-item onClick={close}>
        <KeyRound size={16} aria-hidden="true" /> Step-up walkthrough
      </Link>
      <Link href="/walkthroughs/sign-out" className="menu-item" data-menu-item onClick={close}>
        <LogOut size={16} aria-hidden="true" /> Sign out (walkthrough)
      </Link>
    </>
  );
}

export function Shell({ state, children }: { state: PreviewState; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const prefs = usePrefs();
  const me = actorOf(state);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const lastPath = useRef(pathname);
  const unread = notifications(state).filter((n) => !n.read).length;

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
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      query.removeEventListener("change", onChange);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const trail = crumbs(pathname);
  const personaLabel = ROLES[state.personaRole].label;

  return (
    <div className="app-shell">
      <a href="#main" className="fixed top-3 left-3 z-[100] -translate-y-20 rounded-md bg-surface-3 px-4 py-2 text-sm font-medium text-fg focus:translate-y-0">
        {messages.nav.skip}
      </a>

      <aside className="app-sidebar" aria-label="Staff console navigation">
        {renderSidebar(state, pathname, { rail: true, collapsed: prefs["ui.sidebar.collapsed"] })}
      </aside>

      <dialog
        ref={drawerRef}
        className="app-drawer"
        aria-label="Staff console navigation"
        onClose={() => {
          setDrawerOpen(false);
          menuButtonRef.current?.focus();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setDrawerOpen(false);
        }}
      >
        <div className="flex items-center justify-end">
          <button type="button" className="icon-button" aria-label={messages.nav.closeMenu} onClick={() => setDrawerOpen(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {renderSidebar(state, pathname, { rail: false, collapsed: false, drawer: true, onNavigate: () => setDrawerOpen(false) })}
      </dialog>

      <div className="app-main">
        <div className="env-band" role="note" aria-label="Environment">
          <Shield size={13} aria-hidden="true" />
          <strong>{messages.env.label}</strong>
          <span className="env-sep" aria-hidden="true" />
          <span className="truncate">{messages.env.preview}</span>
        </div>
        <header className="app-topbar">
          <button
            ref={menuButtonRef}
            type="button"
            className="icon-button menu-button"
            aria-label={messages.nav.openMenu}
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="breadcrumbs">
              <li className="crumb-root">
                <Link href="/">Staff console</Link>
              </li>
              {trail.map((c, i) => {
                const last = i === trail.length - 1;
                return (
                  <li key={`${c.label}-${i}`}>
                    <ChevronRight size={14} aria-hidden="true" className={`flex-none subtle ${i === 0 ? "crumb-sep" : ""}`} />
                    {c.href && !last ? <Link href={c.href}>{c.label}</Link> : <span aria-current={last ? "page" : undefined}>{c.label}</span>}
                  </li>
                );
              })}
            </ol>
          </nav>
          <button type="button" className="search-trigger" aria-label="Search the console" aria-keyshortcuts="Control+K Meta+K" onClick={() => setPaletteOpen(true)}>
            <Search size={15} aria-hidden="true" />
            <span className="search-label">Search</span>
            <kbd>⌘K</kbd>
          </button>
          <Popover
            label={`${messages.preview.persona}: ${personaLabel}`}
            panelLabel="Preview persona selector"
            triggerClassName="persona-trigger"
            trigger={
              <>
                <span className="persona-prefix">Persona:</span>
                <span>{personaLabel}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </>
            }
          >
            {(close) => renderPersonaMenu(state, close)}
          </Popover>
          <Popover
            label={unread ? `Notifications, ${unread} unread` : "Notifications"}
            panelLabel="Notifications"
            triggerClassName="icon-button"
            trigger={
              <>
                <Bell size={18} aria-hidden="true" />
                {unread ? <span className="dot" aria-hidden="true">{unread}</span> : null}
              </>
            }
          >
            {(close) => renderNotifications(state, close, (href) => router.push(href))}
          </Popover>
          <Popover label={`Account: ${me.name}`} panelLabel="Account" triggerClassName="icon-button" trigger={<Avatar name={me.name} size="sm" />}>
            {(close) => renderAccount(state, prefs["ui.theme"], prefs["ui.density"], close)}
          </Popover>
        </header>
        <PreviewBar state={state} />
        <main id="main" tabIndex={-1} className="app-content outline-none">
          {children}
        </main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} state={state} />
    </div>
  );
}

function PreviewBar({ state }: { state: PreviewState }) {
  return (
    <div className="preview-bar" role="region" aria-label="Fixture preview controls">
      <span>
        <strong>Isolated fixture preview.</strong> Synthetic data; every decision is simulated in this browser and is not
        evidence of server enforcement.
      </span>
      <span className="flex items-center gap-2" style={{ marginLeft: "auto" }}>
        <label htmlFor="approver-pool" className="muted">
          {messages.preview.pool}
        </label>
        <select
          id="approver-pool"
          className="af-select"
          style={{ height: "var(--af-control-height-sm)", width: "auto" }}
          value={state.pool}
          onChange={(e) => actions.setApproverPool(e.target.value as "dual" | "single_operator")}
        >
          <option value="dual">Several eligible approvers</option>
          <option value="single_operator">Sole operator (no second approver)</option>
        </select>
        <button type="button" className="af-btn" data-variant="ghost" data-size="sm" onClick={() => actions.resetPreview()}>
          {messages.preview.reset}
        </button>
      </span>
    </div>
  );
}
