"use client";

import { ChevronRight, Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useSettingsNav } from "@/components/settings/settings-context";
import { useViewportBand, type ViewportBand } from "@/components/workspace/viewport";
import { shellLayout } from "@/lib/prefs";

/**
 * The workspace's frame, shared by the preview and the live app: the sidebar (a rail or a drawer by
 * width), the top bar with the breadcrumb, and the main region. It holds no data of its own; each
 * build passes its own sidebar, breadcrumb and top-bar controls. It must import nothing from
 * `src/preview` (the live-imports test walks it).
 */

export const SIDEBAR_ID = "app-sidebar";
export const DRAWER_ID = "app-drawer";

export interface Crumb {
  label: string;
  href?: string;
}

/** What a sidebar needs to know about where it is drawn and how to reach the drawer. */
export interface SidebarPlacement {
  /** Drawn inside the drawer dialog rather than as the sidebar. */
  drawer: boolean;
  band: ViewportBand;
  drawerOpen: boolean;
  onOpenDrawer: () => void;
  onCloseDrawer?: () => void;
  /** Called when a link in the sidebar is followed: the drawer closes. */
  onNavigate?: () => void;
  /** Opens search; in the drawer it closes the drawer first. */
  onSearch: () => void;
  toggleRef?: Ref<HTMLButtonElement>;
}

/**
 * Draws a build's sidebar. The frame hands the placement over as props, so the ref and the
 * handlers that read refs are passed to a component, never to a function called during render.
 */
function SidebarSlot({
  render,
  ...placement
}: SidebarPlacement & { render: (placement: SidebarPlacement) => ReactNode }) {
  return render(placement);
}

export function ShellFrame({
  sidebar,
  scopeLabel,
  crumbs,
  topbarEnd,
  belowTopbar,
  overlays,
  onSearch,
  children,
}: {
  sidebar: (placement: SidebarPlacement) => ReactNode;
  /** The first breadcrumb: the organization's name. */
  scopeLabel: string;
  crumbs: readonly Crumb[];
  topbarEnd?: ReactNode;
  belowTopbar?: ReactNode;
  /** Dialogs and notices drawn after the main region. */
  overlays?: ReactNode;
  /** Search: ⌘K and the sidebar's Search item open it. Without it, ⌘K does nothing here. */
  onSearch?: () => void;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const settings = useSettingsNav();
  const band = useViewportBand();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const lastPath = useRef(pathname);
  const searchRef = useRef(onSearch);
  useEffect(() => {
    searchRef.current = onSearch;
  }, [onSearch]);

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
        const settingsSearch = document.getElementById("settings-search");
        if (settingsSearch && settingsSearch.closest("dialog[open]")) {
          event.preventDefault();
          settingsSearch.focus();
        } else if (searchRef.current) {
          event.preventDefault();
          searchRef.current();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openDrawer = () => setDrawerOpen(true);
  const search = () => searchRef.current?.();

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      <aside id={SIDEBAR_ID} className="app-sidebar" aria-label="AgentForge navigation">
        <SidebarSlot
          render={sidebar}
          drawer={false}
          band={band}
          drawerOpen={drawerOpen}
          onOpenDrawer={openDrawer}
          onSearch={search}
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
          <SidebarSlot
            render={sidebar}
            drawer
            band={band}
            drawerOpen
            onOpenDrawer={openDrawer}
            onCloseDrawer={() => setDrawerOpen(false)}
            onNavigate={() => setDrawerOpen(false)}
            onSearch={() => {
              setDrawerOpen(false);
              search();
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
              <li className="crumb-org">{scopeLabel}</li>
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
          {topbarEnd}
        </header>

        {belowTopbar}

        <main
          id="main"
          tabIndex={-1}
          className="app-content outline-none"
          data-settings-open={settings.raw !== null || undefined}
        >
          {children}
        </main>
      </div>

      {overlays}
    </div>
  );
}
