"use client";

import { ArrowRight, History, Inbox as InboxIcon, X } from "lucide-react";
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
import { useOrgContext } from "@/preview/context";
import type { Task } from "@/preview/types";
import { Status, Time } from "./ui";

export type InboxView = "attention" | "recent";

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

const InboxContext = createContext<{ open: (view?: InboxView) => void; isOpen: boolean } | null>(
  null,
);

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
  const value = useMemo(
    () => ({
      isOpen: view !== null,
      open: (v: InboxView = "attention") => {
        opener.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setView(v);
      },
    }),
    [view],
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
      </span>
      {n ? (
        <span className="inbox-count tabular" aria-hidden="true">
          {n > 9 ? "9+" : n}
        </span>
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
  ];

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
