"use client";

import { ArrowRight, Bell, History, Inbox as InboxIcon, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Badge } from "@agentforge/ui/react";
import { useOrgContext, type OrgContext } from "@/preview/context";
import { usePreviewState } from "@/preview/store";
import type { SettingValue } from "@/lib/settings";
import type { Task } from "@/preview/types";
import { Status, Time } from "./ui";

export type InboxView = "attention" | "recent" | "updates";

export interface AttentionItem {
  id: string;
  label: string;
  href: string;
  tag: string;
  tone: "warning" | "danger" | "accent";
}

/**
 * What waits for you in the organization: reviews awaiting a decision, plans awaiting approval, high
 * and critical findings you can see, repositories in error and your own invitations. Recent tasks
 * are the others, newest first; an item is in one list, never both.
 */
export function useAttention(): { attention: AttentionItem[]; recent: Task[] } {
  const ctx = useOrgContext();
  const { scoped, data } = ctx;
  return useMemo(() => {
    const tasks = [...scoped.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const invites = data.invitations.filter(
      (i) => i.email === data.profile.email && i.status === "pending",
    );
    const attention: AttentionItem[] = [
      ...scoped.reviews
        .filter((r) => r.status === "awaiting")
        .map((r) => ({
          id: r.id,
          label: scoped.changes.find((c) => c.id === r.changeId)?.title ?? r.changeId.toUpperCase(),
          href: ctx.href(`reviews/${r.id}`),
          tag: "Review",
          tone: "warning" as const,
        })),
      ...tasks
        .filter((t) => t.status === "awaiting_approval")
        .map((t) => ({
          id: t.id,
          label: t.title,
          href: ctx.href(`tasks/${t.id}`),
          tag: "Approve plan",
          tone: "warning" as const,
        })),
      ...(ctx.can("findings.view")
        ? scoped.findings
            .filter(
              (f) =>
                (f.severity === "critical" || f.severity === "high") &&
                (f.status === "open" || f.status === "triaged"),
            )
            .map((f) => ({
              id: f.id,
              label: f.title,
              href: ctx.href(`findings/${f.id}`),
              tag: f.severity === "critical" ? "Critical finding" : "High finding",
              tone: "danger" as const,
            }))
        : []),
      ...scoped.repositories
        .filter((r) => r.connection === "error")
        .map((r) => ({
          id: r.id,
          label: `${r.fullName}: ${r.connectionDetail}`,
          href: ctx.href(`repositories/${r.id}`),
          tag: "Repository",
          tone: "danger" as const,
        })),
      ...invites.map((i) => ({
        id: i.id,
        label: `Join ${data.organizations.find((o) => o.id === i.orgId)?.name ?? "an organization"}`,
        href: `/auth/invitation/${i.token ?? ""}`,
        tag: "Invitation",
        tone: "accent" as const,
      })),
    ];
    const recent = tasks
      .filter((t) => t.status !== "awaiting_approval" && t.status !== "cancelled")
      .slice(0, 8);
    return { attention, recent };
  }, [ctx, scoped, data]);
}

export type UpdateCategory = "organization" | "code" | "deployments";

export interface UpdateItem {
  id: string;
  label: string;
  href: string;
  tag: string;
  tone: "success" | "warning" | "danger" | "info";
  at: string;
  category: UpdateCategory;
}

/**
 * Updates (design draft): things that happened and need no decision, so they are in neither other
 * list. Review decisions, test runs, deployments and people joining, newest first. A category the
 * person turned off in Settings → Notifications is left out; Always-sent messages never come from here.
 */
export function useUpdates(): UpdateItem[] {
  const ctx = useOrgContext();
  const { ui } = usePreviewState();
  return useMemo(() => collectUpdates(ctx, ui.userSettings), [ctx, ui.userSettings]);
}

/** The pure part of useUpdates, so it can be tested without rendering. */
export function collectUpdates(
  ctx: Pick<OrgContext, "scoped" | "data" | "org" | "can" | "href">,
  userSettings: Readonly<Record<string, SettingValue>>,
): UpdateItem[] {
  const { scoped, data } = ctx;
  const off = (c: UpdateCategory) => userSettings[`notifications.me.category.${c}`] === "off";
  const me = data.currentUserId;
  // A review decision records who decided as display text: a person's name, or "You" for a decision
  // made in this preview. Both forms of the current person are their own decision, never an update.
  const myName = data.users.find((u) => u.id === me)?.name;
  const mine = (by: string) => by === "You" || by === myName;
  // Memberships refer to people by user ID.
  const name = (id: string) => data.users.find((u) => u.id === id)?.name ?? "Unknown person";
  const items: UpdateItem[] = [
    ...scoped.reviews.flatMap((r) =>
      r.decisions
        .filter(
          (d) => !mine(d.by) && (d.decision === "approved" || d.decision === "changes_requested"),
        )
        .map((d, i) => ({
          id: `${r.id}-d${i}`,
          label: scoped.changes.find((c) => c.id === r.changeId)?.title ?? r.changeId.toUpperCase(),
          href: ctx.href(`reviews/${r.id}`),
          tag: d.decision === "approved" ? `Approved by ${d.by}` : `Changes requested by ${d.by}`,
          tone: d.decision === "approved" ? ("success" as const) : ("warning" as const),
          at: d.at,
          category: "code" as const,
        })),
    ),
    ...scoped.testRuns.map((t) => ({
      id: t.id,
      label: t.label,
      href: ctx.href(`tests/${t.id}`),
      tag: t.status === "passed" ? "Tests passed" : "Tests failed",
      tone: t.status === "passed" ? ("success" as const) : ("danger" as const),
      at: t.startedAt,
      category: "code" as const,
    })),
    ...(ctx.can("deployments.view")
      ? scoped.deployments
          .filter((d) => d.status !== "in_progress")
          .map((d) => ({
            id: d.id,
            label: `${d.version} to ${scoped.environments.find((e) => e.id === d.environmentId)?.name ?? "an environment"}`,
            href: ctx.href(`deployments/${d.id}`),
            tag:
              d.status === "succeeded"
                ? "Deployed"
                : d.status === "failed"
                  ? "Deployment failed"
                  : "Rolled back",
            tone:
              d.status === "succeeded"
                ? ("success" as const)
                : d.status === "failed"
                  ? ("danger" as const)
                  : ("warning" as const),
            at: d.finishedAt ?? d.startedAt,
            category: "deployments" as const,
          }))
      : []),
    ...scoped.memberships
      .filter((m) => m.userId !== me)
      .map((m) => ({
        id: `join-${m.userId}`,
        label: `${name(m.userId)} joined ${ctx.org?.name ?? "the organization"}`,
        href: ctx.href("members"),
        tag: "New member",
        tone: "info" as const,
        at: m.joinedAt,
        category: "organization" as const,
      })),
  ];
  return items
    .filter((i) => !off(i.category))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 20);
}

/** In the preview, updates older than a day start read; newer ones start unread. */
export function initiallyUnread(items: UpdateItem[], now: string): Set<string> {
  const day = 24 * 60 * 60 * 1000;
  return new Set(items.filter((i) => Date.parse(now) - Date.parse(i.at) < day).map((i) => i.id));
}

const InboxContext = createContext<{
  open: (view?: InboxView) => void;
  isOpen: boolean;
  unread: ReadonlySet<string>;
  markRead: (ids: readonly string[]) => void;
} | null>(null);

export function useInbox() {
  const value = useContext(InboxContext);
  if (!value) throw new Error("useInbox needs InboxProvider");
  return value;
}

/**
 * The inbox: a drawer from the right that holds what used to sit under the composer on Home, so the
 * main workspace stays on the task you are describing. Native <dialog> gives the focus trap, Escape
 * and the inert page; a click on the backdrop closes it; focus returns to whatever opened it.
 */
export function InboxProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<InboxView | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const updates = useUpdates();
  const { data } = useOrgContext();
  const [read, setRead] = useState<ReadonlySet<string>>(() => new Set());
  const unread = useMemo(() => {
    const fresh = initiallyUnread(updates, data.now);
    return new Set([...fresh].filter((id) => !read.has(id)));
  }, [updates, data.now, read]);
  const value = useMemo(
    () => ({
      isOpen: view !== null,
      open: (v: InboxView = "attention") => {
        opener.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setView(v);
      },
      unread,
      markRead: (ids: readonly string[]) => setRead((r) => new Set([...r, ...ids])),
    }),
    [view, unread],
  );
  return (
    <InboxContext.Provider value={value}>
      {children}
      <InboxDrawer
        view={view}
        onView={setView}
        onClose={() => {
          setView(null);
          if (opener.current?.isConnected) opener.current.focus();
        }}
      />
    </InboxContext.Provider>
  );
}

export function InboxButton() {
  const inbox = useInbox();
  const { attention } = useAttention();
  const n = attention.length;
  return (
    <button
      type="button"
      className="icon-button inbox-button"
      aria-haspopup="dialog"
      aria-expanded={inbox.isOpen}
      aria-controls="inbox-drawer"
      onClick={() => inbox.open("attention")}
      data-count={n || undefined}
    >
      <InboxIcon size={19} aria-hidden="true" />
      <span className="af-sr-only">
        Inbox
        {n
          ? `, ${n} ${n === 1 ? "item needs" : "items need"} your attention`
          : ", nothing needs your attention"}
        {inbox.unread.size
          ? `, ${inbox.unread.size} unread ${inbox.unread.size === 1 ? "update" : "updates"}`
          : ""}
      </span>
      {n ? (
        <span className="inbox-count tabular" aria-hidden="true">
          {n > 9 ? "9+" : n}
        </span>
      ) : inbox.unread.size ? (
        <span className="inbox-dot" aria-hidden="true" />
      ) : null}
    </button>
  );
}

function InboxDrawer({
  view,
  onView,
  onClose,
}: {
  view: InboxView | null;
  onView: (v: InboxView) => void;
  onClose: () => void;
}) {
  const ctx = useOrgContext();
  const pathname = usePathname();
  const ref = useRef<HTMLDialogElement>(null);
  const { attention, recent } = useAttention();
  const updates = useUpdates();
  const { unread, markRead } = useInbox();
  const lastPath = useRef(pathname);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (view && !d.open) {
      d.showModal();
      d.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
    } else if (!view && d.open) d.close();
  }, [view]);

  useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      ref.current?.close();
    }
  }, [pathname]);

  const tabs: { id: InboxView; label: string; count: number; icon: ReactNode }[] = [
    {
      id: "attention",
      label: "Needs your attention",
      count: attention.length,
      icon: <InboxIcon size={15} aria-hidden="true" />,
    },
    {
      id: "recent",
      label: "Recent tasks",
      count: recent.length,
      icon: <History size={15} aria-hidden="true" />,
    },
    {
      id: "updates",
      label: "Updates",
      count: unread.size,
      icon: <Bell size={15} aria-hidden="true" />,
    },
  ];
  const today = ctx.data.now.slice(0, 10);
  const groups = [
    { id: "today", label: "Today", items: updates.filter((u) => u.at.slice(0, 10) === today) },
    { id: "earlier", label: "Earlier", items: updates.filter((u) => u.at.slice(0, 10) !== today) },
  ].filter((g) => g.items.length > 0);

  return (
    <dialog
      ref={ref}
      id="inbox-drawer"
      className="inbox-drawer"
      aria-labelledby="inbox-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
    >
      {view ? (
        <div className="inbox-body">
          <header className="inbox-head">
            <h2 id="inbox-title" className="inbox-title">
              Inbox
            </h2>
            <button
              type="button"
              className="icon-button"
              aria-label="Close inbox"
              onClick={() => ref.current?.close()}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div role="group" aria-label="Show" className="inbox-tabs">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className="inbox-tab"
                aria-pressed={view === t.id}
                onClick={() => onView(t.id)}
              >
                {t.icon}
                <span>{t.label}</span>
                <span className="inbox-tab-count tabular">{t.count}</span>
              </button>
            ))}
          </div>
          {view === "attention" ? (
            attention.length === 0 ? (
              <p className="inbox-empty">
                Nothing is waiting for you. Reviews, plans to approve and urgent findings appear
                here.
              </p>
            ) : (
              <ul className="inbox-list" aria-label="Needs your attention">
                {attention.map((a) => (
                  <li key={a.id} className="inbox-item" data-link>
                    <div className="min-w-0 flex-1">
                      <Link href={a.href} className="inbox-item-title inbox-item-stretch">
                        {a.label}
                      </Link>
                      <p className="inbox-item-meta">
                        <Badge tone={a.tone}>{a.tag}</Badge>
                      </p>
                    </div>
                    <ArrowRight size={15} aria-hidden="true" className="subtle flex-none" />
                  </li>
                ))}
              </ul>
            )
          ) : view === "updates" ? (
            updates.length === 0 ? (
              <p className="inbox-empty">
                No updates yet. Review decisions, test runs, deployments and new members appear
                here.
              </p>
            ) : (
              <div className="inbox-updates">
                <div className="inbox-updates-bar">
                  <span>{unread.size ? `${unread.size} unread` : "All read"}</span>
                  <button
                    type="button"
                    className="inbox-link-button"
                    disabled={unread.size === 0}
                    onClick={() => markRead(updates.map((u) => u.id))}
                  >
                    Mark all as read
                  </button>
                </div>
                {groups.map((g) => (
                  <section key={g.id} aria-labelledby={`inbox-updates-${g.id}`}>
                    <h3 id={`inbox-updates-${g.id}`} className="inbox-group-title">
                      {g.label}
                    </h3>
                    <ul className="inbox-list" aria-label={`Updates, ${g.label.toLowerCase()}`}>
                      {g.items.map((u) => {
                        const isUnread = unread.has(u.id);
                        return (
                          <li
                            key={u.id}
                            className="inbox-item"
                            data-link
                            data-unread={isUnread || undefined}
                          >
                            <span className="inbox-unread-mark" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                              <Link
                                href={u.href}
                                className="inbox-item-title inbox-item-stretch"
                                onClick={() => markRead([u.id])}
                              >
                                {isUnread ? <span className="af-sr-only">Unread: </span> : null}
                                {u.label}
                              </Link>
                              <p className="inbox-item-meta">
                                <Badge tone={u.tone}>{u.tag}</Badge>
                                <Time iso={u.at} now={ctx.data.now} />
                              </p>
                            </div>
                            <ArrowRight size={15} aria-hidden="true" className="subtle flex-none" />
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )
          ) : recent.length === 0 ? (
            <p className="inbox-empty">No tasks yet. Tasks you start appear here, newest first.</p>
          ) : (
            <ul className="inbox-list" aria-label="Recent tasks">
              {recent.map((t) => {
                const project = ctx.scoped.projects.find((p) => p.id === t.projectId)?.name;
                return (
                  <li key={t.id} className="inbox-item">
                    <div className="min-w-0 flex-1">
                      <Link href={ctx.href(`tasks/${t.id}`)} className="inbox-item-title">
                        {t.title}
                      </Link>
                      <p className="inbox-item-meta">
                        <Status value={t.status} />
                        {project ? <span className="truncate">{project}</span> : null}
                        <span aria-hidden="true">·</span>
                        <Time iso={t.updatedAt} now={ctx.data.now} />
                      </p>
                    </div>
                    {t.status !== "completed" ? (
                      <Link
                        href={ctx.href(`tasks/${t.id}`)}
                        className="af-btn"
                        data-variant="secondary"
                        data-size="sm"
                      >
                        Resume<span className="af-sr-only"> {t.title}</span>
                      </Link>
                    ) : t.changeId ? (
                      <Link
                        href={ctx.href(`changes/${t.changeId}`)}
                        className="af-btn"
                        data-variant="secondary"
                        data-size="sm"
                      >
                        Review changes<span className="af-sr-only"> of {t.title}</span>
                      </Link>
                    ) : (
                      <Link
                        href={ctx.href(`tasks/${t.id}`)}
                        className="af-btn"
                        data-variant="secondary"
                        data-size="sm"
                      >
                        View result<span className="af-sr-only"> of {t.title}</span>
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <footer className="inbox-foot">
            <Link href={ctx.href("tasks")} className="text-sm">
              Open task history
            </Link>
            <span className="inbox-keys" aria-hidden="true">
              <kbd className="kbd">Esc</kbd> close
            </span>
          </footer>
        </div>
      ) : null}
    </dialog>
  );
}
