"use client";

import { MoreHorizontal, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { Badge } from "@agentforge/ui/react";
import { MenuButton, type MenuItem } from "@/components/workspace/Menu";
import { useOrgContext } from "@/preview/context";
import { usePlugins, type PluginView } from "@/preview/plugins";
import type { ConnectionStatus, PluginConnection, PluginListing } from "@/preview/plugin-types";
import { KIND_LABELS, PluginMark, VerifiedMark, byPublisher } from "./PluginMark";

/* Where to come back to ----------------------------------------------------------------- */

const returns = new Map<string, { href: string; scroll: number }>();

/** Remembers the list a plugin was opened from (with its filters) and how far it was scrolled. */
export function rememberReturn(orgId: string, href: string): void {
  returns.set(orgId, { href, scroll: window.scrollY });
}

export function returnFor(orgId: string): { href: string; scroll: number } | undefined {
  return returns.get(orgId);
}

/** Restores the scroll position of a list when the person comes back to it. */
export function useRestoreScroll(orgId: string): void {
  const pathname = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    const saved = returns.get(orgId);
    const here = `${pathname}${search.size ? `?${search}` : ""}`;
    if (saved && saved.href === here && saved.scroll > 0) {
      requestAnimationFrame(() => window.scrollTo({ top: saved.scroll }));
    }
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/* Offline ------------------------------------------------------------------------------ */

function subscribeOnline(fn: () => void) {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
  };
}

/** Whether the browser is offline, or the preview simulates it with `?net=offline`. */
export function useOffline(): boolean {
  const search = useSearchParams();
  const offline = useSyncExternalStore(
    subscribeOnline,
    () => !navigator.onLine,
    () => false,
  );
  return offline || search.get("net") === "offline";
}

/** Whether a media query matches. False on the server and before hydration. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const q = window.matchMedia(query);
      q.addEventListener("change", fn);
      return () => q.removeEventListener("change", fn);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/* Status ------------------------------------------------------------------------------- */

export const CONNECTION_LABELS: Record<ConnectionStatus, string> = {
  connected: "Connected",
  expired: "Sign-in expired",
  error: "Needs attention",
  pending: "Connecting",
  revoked: "Disconnected",
};

export type RowState =
  | "connected"
  | "attention"
  | "paused"
  | "added"
  | "inactive"
  | "not_connected"
  | "planned"
  | "restricted"
  | "requested";

/** One state per plugin for this person, the one its row and its main action follow. */
export function rowState(view: PluginView, listing: PluginListing): RowState {
  const conns = view.connectionsFor(listing.id);
  if (conns.some((c) => c.status === "expired" || c.status === "error")) return "attention";
  if (conns.length && conns.every((c) => c.paused)) return "paused";
  if (conns.length) return "connected";
  const added = view.slice.added.find((a) => a.pluginId === listing.id);
  if (added?.inactiveReason) return "inactive";
  if (added) return "added";
  if (listing.availability === "planned") return "planned";
  if (listing.kind === "connector" && !view.mayConnect(listing.id))
    return view.pendingRequest(listing.id) ? "requested" : "restricted";
  return "not_connected";
}

export const ROW_STATE_LABELS: Record<RowState, string> = {
  connected: "Connected",
  attention: "Needs attention",
  paused: "Turned off",
  added: "Added",
  inactive: "Added, not active",
  not_connected: "Not connected",
  planned: "Planned",
  restricted: "Needs approval",
  requested: "Access requested",
};

const STATE_TONES: Record<RowState, "neutral" | "success" | "warning" | "info"> = {
  connected: "success",
  attention: "warning",
  paused: "neutral",
  added: "neutral",
  inactive: "warning",
  not_connected: "neutral",
  planned: "neutral",
  restricted: "info",
  requested: "info",
};

export function StateBadge({ state }: { state: RowState }) {
  return <Badge tone={STATE_TONES[state]}>{ROW_STATE_LABELS[state]}</Badge>;
}

/** "Connector · By AgentForge": the kind and the publisher. */
export function ProviderLine({ listing }: { listing: PluginListing }) {
  return (
    <span className="plugin-provider">
      {KIND_LABELS[listing.kind]}
      <span aria-hidden="true"> · </span>
      {byPublisher(listing)}
    </span>
  );
}

export function PluginName({ listing }: { listing: PluginListing }) {
  return (
    <span className="plugin-name">
      <span className="truncate">{listing.name}</span>
      {listing.verification ? <VerifiedMark source={listing.verification.source} /> : null}
    </span>
  );
}

/* Rows --------------------------------------------------------------------------------- */

/**
 * A row of "Your plugins": the plugin, its state, and an account menu with the accounts connected
 * here and what can be done with each.
 */
export function YourPluginRow({ listing }: { listing: PluginListing }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const conns = view.connectionsFor(listing.id);
  const state = rowState(view, listing);
  const href = ctx.href(`plugins/${listing.id}`);
  const items: MenuItem[] = [
    ...conns.flatMap((c): MenuItem[] => [
      {
        type: "heading",
        label: `${c.account} · ${c.owner === "organization" ? "Organization" : "Personal"}`,
      },
      ...(c.status === "expired" || c.status === "error"
        ? [
            {
              type: "link",
              href: ctx.href(
                `plugins/${listing.id}/connect?account=${encodeURIComponent(c.account)}`,
              ),
              label: "Reconnect",
            } as MenuItem,
          ]
        : []),
    ]),
    { type: "link", href, label: "Open details" },
    ...(listing.multiAccount && listing.availability === "available" && conns.length
      ? [
          {
            type: "link",
            href: ctx.href(`plugins/${listing.id}/connect?another=1`),
            label: "Add another account",
          } as MenuItem,
        ]
      : []),
    { type: "separator" },
    conns.length
      ? { type: "link", href: `${href}#connections`, label: "Manage connections" }
      : {
          type: "action",
          label: "Remove from your plugins",
          onSelect: () => view.store.removePlugin(view.orgId, listing.id),
        },
  ];
  return (
    <li className="plugin-row">
      <Link
        href={href}
        className="plugin-row-link"
        onClick={() => rememberReturn(view.orgId, currentUrl())}
      >
        <PluginMark listing={listing} />
        <span className="plugin-row-text">
          <PluginName listing={listing} />
          <ProviderLine listing={listing} />
        </span>
      </Link>
      {state !== "connected" && state !== "added" ? <StateBadge state={state} /> : null}
      <MenuButton
        className="icon-button plugin-row-menu"
        label={`${listing.name}: accounts and actions`}
        items={items}
        align="end"
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </MenuButton>
    </li>
  );
}

export function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * A directory row: mark, name, publisher, a short description, the state, and one action. Add
 * (to Your plugins) is never the same as Connect (which sends you to the provider).
 */
export function DirectoryRow({ listing, offline }: { listing: PluginListing; offline: boolean }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const router = useRouter();
  const state = rowState(view, listing);
  const href = ctx.href(`plugins/${listing.id}`);
  const open = () => {
    rememberReturn(view.orgId, currentUrl());
    router.push(href);
  };
  let action: { label: string; run: () => void; icon?: boolean } | null = null;
  if (state === "not_connected" && listing.kind === "skill")
    action = {
      label: "Add",
      icon: true,
      run: () => view.store.addPlugin(view.orgId, listing.id, ctx.data.now),
    };
  else if (state === "not_connected")
    action = {
      label: "Connect",
      run: () => router.push(ctx.href(`plugins/${listing.id}/connect`)),
    };
  else if (state === "attention")
    action = {
      label: "Reconnect",
      run: () => router.push(ctx.href(`plugins/${listing.id}/connect`)),
    };
  else if (state === "restricted") action = { label: "Request access", run: open };
  const runsCode = listing.runsCode && action?.label === "Add";
  return (
    <li className="plugin-row" data-directory>
      <Link
        href={href}
        className="plugin-row-link"
        onClick={() => rememberReturn(view.orgId, currentUrl())}
      >
        <PluginMark listing={listing} />
        <span className="plugin-row-text">
          <PluginName listing={listing} />
          <span className="plugin-summary">{listing.summary}</span>
          <ProviderLine listing={listing} />
        </span>
      </Link>
      <span className="plugin-row-end">
        {state !== "not_connected" ? <StateBadge state={state} /> : null}
        {action && !runsCode ? (
          action.icon ? (
            <button
              type="button"
              className="icon-button plugin-row-add"
              aria-label={`Add ${listing.name}`}
              data-tip={`Add ${listing.name}`}
              disabled={offline}
              onClick={action.run}
            >
              <Plus size={17} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="af-btn plugin-row-action"
              data-size="sm"
              data-variant="secondary"
              disabled={offline && action.label !== "Request access"}
              onClick={action.run}
            >
              {action.label}
              <span className="af-sr-only"> {listing.name}</span>
            </button>
          )
        ) : null}
        {runsCode ? (
          <button
            type="button"
            className="icon-button plugin-row-add"
            aria-label={`Add ${listing.name}`}
            onClick={open}
          >
            <Plus size={17} aria-hidden="true" />
          </button>
        ) : null}
      </span>
    </li>
  );
}

/** The connections of a plugin shown to this person, organization installations first. */
export function sortConnections(conns: readonly PluginConnection[]): PluginConnection[] {
  return [...conns].sort((a, b) => (a.owner === b.owner ? 0 : a.owner === "organization" ? -1 : 1));
}
