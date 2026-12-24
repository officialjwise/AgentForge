"use client";

import { PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import { Mark } from "@/components/shell/Logo";
import { DRAWER_ID, SIDEBAR_ID } from "@/components/shell/ShellFrame";
import type { ViewportBand } from "@/components/workspace/viewport";
import { setPref, usePrefs } from "@/lib/prefs";

/**
 * Parts of the workspace sidebar that the preview and the live app share: the toggle, a navigation
 * item and the header with the brand link. They hold no data; each sidebar passes its own links.
 */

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

export function NavItem({
  href,
  label,
  icon,
  current,
  onNavigate,
  primary,
}: {
  href: string;
  label: string;
  icon: ReactNode;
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

/** The sidebar's header: the brand link home, and the toggle (or, in the drawer, the close button). */
export function SidebarHeader({
  homeHref,
  onHome,
  drawer,
  band,
  drawerOpen,
  onOpenDrawer,
  onCloseDrawer,
  onNavigate,
  toggleRef,
}: {
  homeHref: string;
  onHome: boolean;
  drawer?: boolean;
  band: ViewportBand;
  drawerOpen: boolean;
  onOpenDrawer: () => void;
  onCloseDrawer?: () => void;
  onNavigate?: () => void;
  toggleRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <div className="sidebar-header">
      <Link
        href={homeHref}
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
  );
}
