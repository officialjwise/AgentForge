"use client";

import { Activity, Bell, Keyboard, LogOut, Moon, Search, Settings, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Avatar } from "@agentforge/ui/react";
import type { PanelId } from "@/domain/panels";
import { ROLES } from "@/domain/roles";
import { NOTIFY_CATEGORIES, setPref, usePrefs } from "@/lib/prefs";
import {
  actionQueue,
  actions,
  actorOf,
  notifications,
  PREVIEW_COPY,
  PreviewToolsButton,
  type PreviewState,
} from "@/preview/runtime";
import { Toaster } from "../ui/Toaster";
import { CommandPalette } from "./CommandPalette";
import { Frame } from "./Frame";
import { Popover } from "./Popover";
import { SettingsDialog } from "./SettingsDialog";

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

/* Shell -------------------------------------------------------------------------------------- */

/** The fixture preview's shell: the console's frame with the preview's data and tools in it. */
export function Shell({ state, children }: { state: PreviewState; children: ReactNode }) {
  const pathname = usePathname();
  const prefs = usePrefs();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settings, setSettings] = useState<{ open: boolean; section: "profile" | "shortcuts" }>({
    open: false,
    section: "profile",
  });
  const me = actorOf(state);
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
      } else if (!typing && e.key === "?") {
        if (document.querySelector("dialog[open]")) return;
        e.preventDefault();
        openSettings("shortcuts");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSettings]);

  const topbar = (
    <>
      <button
        type="button"
        className="search-trigger"
        onClick={() => setPaletteOpen(true)}
        aria-keyshortcuts={isMac() ? "Meta+K" : "Control+K"}
      >
        <Search size={14} aria-hidden="true" />
        <span className="search-label">Search…</span>
        <kbd>{mod} K</kbd>
      </button>
      <PreviewToolsButton s={state} pathname={pathname} />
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
    </>
  );

  return (
    <>
      <Frame
        band={PREVIEW_COPY.band}
        roles={me.roles}
        counts={navCounts(state)}
        account={{
          name: me.name,
          detail: ROLES[state.personaRole].label,
          menu: (close) => <AccountMenu s={state} close={close} openSettings={openSettings} />,
        }}
        topbar={topbar}
      >
        {children}
      </Frame>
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
