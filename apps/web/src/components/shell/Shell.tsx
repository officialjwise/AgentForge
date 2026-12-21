"use client";

import { ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar, Badge } from "@agentforge/ui/react";
import { setPref, usePrefs } from "@/lib/prefs";
import { readPreview, withPreview } from "@/lib/preview";
import { messages } from "@/messages/en";
import { Mark } from "./Logo";
import { isCurrent, navGroups, pageContext } from "./nav";
import { PreviewBar } from "./PreviewBar";

interface ShellProps {
  organizationName: string;
  userName: string;
  children: ReactNode;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function NavList({ onNavigate, rail = false }: { onNavigate?: () => void; rail?: boolean }) {
  const pathname = usePathname();
  const preview = readPreview(useSearchParams());
  return (
    <nav aria-label={messages.nav.label} className="flex flex-col gap-5">
      {navGroups.map((group) => (
        <div key={group.id}>
          <p className={`nav-group-label ${rail ? "rail-hide" : ""}`} id={`nav-${group.id}${rail ? "-d" : ""}`}>
            {group.label}
          </p>
          <ul className="nav-list" aria-labelledby={`nav-${group.id}${rail ? "-d" : ""}`}>
            {group.items.map((item) => {
              const current = isCurrent(item, pathname);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={withPreview(item.href, preview)}
                    className="nav-link"
                    aria-current={current ? "page" : undefined}
                    data-tip={item.label}
                    onClick={onNavigate}
                  >
                    <Icon size={18} aria-hidden="true" className="flex-none" />
                    <span className="nav-label">{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function SidebarBody({
  organizationName,
  userName,
  role,
  onNavigate,
  drawer = false,
}: {
  organizationName: string;
  userName: string;
  role: string;
  onNavigate?: () => void;
  drawer?: boolean;
}) {
  const preview = readPreview(useSearchParams());
  const prefs = usePrefs();
  const collapsed = prefs["ui.sidebar.collapsed"];
  return (
    <>
      <Link href={withPreview("/", preview)} className="brand-link" onClick={onNavigate} aria-label="AgentForge home">
        <Mark size={26} />
        <span className="brand-name rail-hide">{messages.product.name}</span>
      </Link>

      <div className="org-block rail-hide" role="group" aria-label="Organization">
        <span className="org-tile" aria-hidden="true">
          {initials(organizationName)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{organizationName}</span>
          <span className="subtle block text-xs">Synthetic organization</span>
        </span>
      </div>

      <NavList onNavigate={onNavigate} rail={!drawer} />

      <div className="sidebar-footer">
        <div className="user-block">
          <Avatar name={userName} />
          <span className="rail-hide min-w-0">
            <span className="block truncate text-sm font-medium">{userName}</span>
            <Badge tone="neutral">{role}</Badge>
          </span>
        </div>
        {!drawer ? (
          <button
            type="button"
            className="nav-link collapse-button"
            aria-pressed={collapsed}
            aria-label={collapsed ? messages.nav.expand : messages.nav.collapse}
            data-tip={collapsed ? messages.nav.expand : messages.nav.collapse}
            onClick={() => setPref("ui.sidebar.collapsed", !collapsed)}
            style={{ border: 0, background: "transparent", font: "inherit", cursor: "pointer", width: "100%" }}
          >
            {collapsed ? (
              <PanelLeftOpen size={18} aria-hidden="true" className="flex-none" />
            ) : (
              <PanelLeftClose size={18} aria-hidden="true" className="flex-none" />
            )}
            <span className="nav-label">{collapsed ? messages.nav.expand : messages.nav.collapse}</span>
          </button>
        ) : null}
      </div>
    </>
  );
}

export function Shell({ organizationName, userName, children }: ShellProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const preview = readPreview(searchParams);
  const { crumbs } = pageContext(pathname);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const lastPath = useRef(pathname);

  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (drawerOpen && !dialog.open) dialog.showModal();
    if (!drawerOpen && dialog.open) dialog.close();
  }, [drawerOpen]);

  // A route change closes the drawer (the link handler also closes it; this covers history navigation).
  useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      drawerRef.current?.close();
    }
  }, [pathname]);

  // Keep the drawer from staying open if the window is resized to the desktop layout.
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const onChange = () => {
      if (query.matches) drawerRef.current?.close();
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const roleLabel = preview.role;

  return (
    <div className="app-shell">
      <a
        href="#main"
        className="fixed top-3 left-3 z-[100] -translate-y-20 rounded-md bg-surface-3 px-4 py-2 text-sm font-medium text-fg focus:translate-y-0"
      >
        {messages.nav.skip}
      </a>

      <aside className="app-sidebar" aria-label={`${messages.product.name} navigation`}>
        <SidebarBody organizationName={organizationName} userName={userName} role={roleLabel} />
      </aside>

      <dialog
        ref={drawerRef}
        className="app-drawer"
        aria-label={messages.nav.label}
        onClose={() => {
          setDrawerOpen(false);
          menuButtonRef.current?.focus();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setDrawerOpen(false);
        }}
      >
        <div className="flex items-center justify-end">
          <button
            type="button"
            className="icon-button"
            aria-label={messages.nav.closeMenu}
            onClick={() => setDrawerOpen(false)}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <SidebarBody
          organizationName={organizationName}
          userName={userName}
          role={roleLabel}
          drawer
          onNavigate={() => setDrawerOpen(false)}
        />
      </dialog>

      <div className="app-main">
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
              <li className="crumb-org">{organizationName}</li>
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  <li key={crumb.label}>
                    <ChevronRight size={14} aria-hidden="true" className={`flex-none subtle ${index === 0 ? "crumb-sep" : ""}`} />
                    {crumb.href && !last ? (
                      <Link href={withPreview(crumb.href, preview)} style={{ color: "inherit" }}>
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
        </header>

        <PreviewBar />

        <main id="main" tabIndex={-1} className="app-content outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
