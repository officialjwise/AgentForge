"use client";

import {
  ArrowLeft,
  Bell,
  Bot,
  Building2,
  ChevronRight,
  CreditCard,
  Gauge,
  KeyRound,
  Palette,
  Plug,
  Search,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@agentforge/ui/react";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  buildSearchIndex,
  searchSettings,
  sectionById,
  type SettingsSearchEntry,
  type SettingsSectionDef,
  type SettingsSectionId,
} from "@/preview/settings-nav";
import { useViewportBand } from "@/components/workspace/viewport";
import { SettingsLink } from "./common";
import { useSettingsNav } from "./settings-context";
import { ApiPanel, ModelsPanel } from "./panels/engineering";
import { AccountPanel, AppearancePanel, LoginPanel, NotificationsPanel } from "./panels/personal";
import { BillingPanel, UsagePanel } from "./panels/plan";
import { GeneralPanel, IntegrationsPanel, PeoplePanel } from "./panels/workspace";

const ICONS: Record<SettingsSectionId, ReactNode> = {
  account: <UserRound size={16} aria-hidden="true" />,
  login: <ShieldCheck size={16} aria-hidden="true" />,
  appearance: <Palette size={16} aria-hidden="true" />,
  notifications: <Bell size={16} aria-hidden="true" />,
  general: <Building2 size={16} aria-hidden="true" />,
  people: <Users size={16} aria-hidden="true" />,
  integrations: <Plug size={16} aria-hidden="true" />,
  usage: <Gauge size={16} aria-hidden="true" />,
  billing: <CreditCard size={16} aria-hidden="true" />,
  models: <Bot size={16} aria-hidden="true" />,
  api: <KeyRound size={16} aria-hidden="true" />,
};

const DEFAULT_SECTION: SettingsSectionId = "account";
const INDEX = buildSearchIndex();
/** What Tab can reach inside the dialog (used to wrap focus at its ends). */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function Panel({ id, item }: { id: SettingsSectionId; item: readonly string[] }) {
  switch (id) {
    case "account":
      return <AccountPanel />;
    case "login":
      return <LoginPanel />;
    case "appearance":
      return <AppearancePanel />;
    case "notifications":
      return <NotificationsPanel />;
    case "general":
      return <GeneralPanel />;
    case "people":
      return <PeoplePanel item={item} />;
    case "integrations":
      return <IntegrationsPanel item={item} />;
    case "usage":
      return <UsagePanel />;
    case "billing":
      return <BillingPanel item={item} />;
    case "models":
      return <ModelsPanel />;
    case "api":
      return <ApiPanel />;
  }
}

/** Reveals an element after a section renders: scroll it into view, highlight it briefly, focus it. */
function reveal(root: HTMLElement, id: string) {
  const el = root.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
  if (!el) return;
  const row = el.closest<HTMLElement>(".sd-row, .sd-group") ?? el;
  // Scroll only the content pane (scrollIntoView would also move the dialog's own frame).
  const offset = row.getBoundingClientRect().top - root.getBoundingClientRect().top;
  const centre = id.startsWith("section-") ? 16 : (root.clientHeight - row.offsetHeight) / 2;
  root.scrollTop += offset - Math.max(16, centre);
  row.classList.remove("sd-flash");
  void row.offsetWidth;
  row.classList.add("sd-flash");
  window.setTimeout(() => row.classList.remove("sd-flash"), 1800);
  const focusable = el.matches("input, select, textarea, button, a[href], [tabindex]")
    ? el
    : el.querySelector<HTMLElement>("input, select, textarea, button, a[href]");
  focusable?.focus({ preventScroll: true });
}

/**
 * Settings: one large dialog over the current work. The page underneath stays mounted and inert, so
 * a task draft, filters, scroll position or an open diff are exactly as they were after closing.
 */
export function SettingsDialog() {
  const nav = useSettingsNav();
  const ctx = useOrgContext();
  const band = useViewportBand();
  const narrow = band === "phone";
  const ref = useRef<HTMLDialogElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const open = nav.raw !== null;

  const visible = (s: SettingsSectionDef) => s.capability === null || ctx.can(s.capability);
  const loc = nav.location;
  const requested = loc?.section ?? null;
  // Wide screens always show a section; narrow screens show the list until one is chosen.
  const sectionId: SettingsSectionId | null = requested ?? (narrow ? null : DEFAULT_SECTION);
  const section = sectionId ? sectionById(sectionId)! : null;
  const allowed = section ? visible(section) : true;
  // ctx.can is memoised with the context, so it changes only when the role or the data does.
  const can = ctx.can;
  const results = useMemo(
    () =>
      searchSettings(INDEX, query, (id) => {
        const s = sectionById(id)!;
        return s.capability === null || can(s.capability);
      }),
    [query, can],
  );

  // Open and close the native modal with the URL; remember and restore the opener's focus.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
      dialog.showModal();
      if (!narrow || !requested) searchRef.current?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      dialog.close();
      const back = opener.current;
      opener.current = null;
      (back?.isConnected ? back : document.getElementById("main"))?.focus({ preventScroll: true });
    }
  }, [open, narrow, requested]);

  // After a section (or an anchor in it) renders, reveal what search or the URL pointed at.
  const anchor = loc?.anchor ?? null;
  const itemKey = loc?.item.join("/") ?? "";
  useEffect(() => {
    if (!open || !contentRef.current) return;
    const root = contentRef.current;
    const target = nav.takeTarget() ?? (anchor ? `section-${anchor}` : null);
    if (target) {
      const t = window.setTimeout(() => reveal(root, target), 0);
      return () => window.clearTimeout(t);
    }
    root.scrollTop = 0;
  }, [open, sectionId, anchor, itemKey, nav]);

  // The unsaved-changes question takes focus; everything else in the dialog waits for it.
  const guardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (nav.guard) guardRef.current?.querySelector<HTMLButtonElement>("[data-guard-save]")?.focus();
  }, [nav.guard]);

  function choose(entry: SettingsSearchEntry) {
    nav.open(entry.location, entry.target);
  }

  const showList = !narrow || !section;
  const showContent = !narrow || !!section;

  return (
    <dialog
      ref={ref}
      className="settings-dialog"
      aria-labelledby="settings-title"
      data-narrow={narrow || undefined}
      onCancel={(e) => {
        // React passes a nested dialog's cancel and close up to this one; only its own count here.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (nav.guard) nav.guard.keep();
        else if (document.activeElement === searchRef.current && query) setQuery("");
        else nav.close();
      }}
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        // A second Escape can close a native dialog without a cancelable event: reopen and ask.
        if (nav.raw !== null) {
          ref.current?.showModal();
          nav.close();
        }
      }}
      onClick={(e) => {
        if (e.target === ref.current) nav.close();
      }}
      onKeyDown={(e) => {
        // A native modal lets Tab leave the last control for the browser's own interface; keep focus
        // in the dialog instead, as the design says, by wrapping at both ends.
        if (e.key !== "Tab" || !ref.current) return;
        const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (el) => el.getClientRects().length > 0 && !el.closest("[inert]"),
        );
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }}
    >
      {open ? (
        <div className="sd-frame">
          <header className="sd-header" inert={nav.guard ? true : undefined}>
            {narrow && section ? (
              <button
                type="button"
                className="sd-icon-button"
                onClick={() => nav.open("")}
                aria-label="Back to all settings"
              >
                <ArrowLeft size={18} aria-hidden="true" />
              </button>
            ) : null}
            <h2 id="settings-title" className="sd-title">
              Settings
            </h2>
            <span className="sd-header-org">
              <Building2 size={13} aria-hidden="true" /> {ctx.org?.name} · {ROLE_LABELS[ctx.role]}
            </span>
            <button
              type="button"
              className="sd-icon-button sd-close"
              onClick={() => nav.close()}
              aria-label="Close settings"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="sd-body" inert={nav.guard ? true : undefined}>
            {showList ? (
              <nav className="sd-nav" aria-label="Settings sections">
                <div className="sd-search">
                  <Search size={14} aria-hidden="true" className="sd-search-icon" />
                  <label htmlFor="settings-search" className="af-sr-only">
                    Search settings
                  </label>
                  <input
                    ref={searchRef}
                    id="settings-search"
                    type="search"
                    className="sd-search-input"
                    placeholder="Search settings"
                    autoComplete="off"
                    spellCheck={false}
                    value={query}
                    aria-controls={query.trim() ? "settings-search-results" : undefined}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && results[0]) {
                        e.preventDefault();
                        choose(results[0]);
                      } else if (e.key === "ArrowDown" && results.length) {
                        e.preventDefault();
                        document
                          .querySelector<HTMLElement>("#settings-search-results button")
                          ?.focus();
                      }
                    }}
                  />
                  {query ? (
                    <button
                      type="button"
                      className="sd-search-clear"
                      onClick={() => {
                        setQuery("");
                        searchRef.current?.focus();
                      }}
                    >
                      Clear<span className="af-sr-only"> search</span>
                    </button>
                  ) : null}
                </div>
                {/* Always present, so screen readers announce the count as it changes. */}
                <p className="af-sr-only" role="status" aria-live="polite">
                  {!query.trim()
                    ? ""
                    : results.length
                      ? `${results.length} ${results.length === 1 ? "result" : "results"}`
                      : "No results"}
                </p>
                <div className="sd-nav-scroll">
                  {query.trim() ? (
                    <div id="settings-search-results">
                      {results.length === 0 ? (
                        <div className="sd-search-empty">
                          <p>No settings match “{query.trim()}”.</p>
                          <p className="subtle">
                            Try “invoice”, “theme”, “members” or a setting key such as
                            tables.defaultPageSize.
                          </p>
                        </div>
                      ) : (
                        <ul className="sd-results">
                          {results.slice(0, 30).map((r) => (
                            <li key={r.id}>
                              <button
                                type="button"
                                className="sd-result"
                                onClick={() => choose(r)}
                                onKeyDown={(e) => {
                                  const items = Array.from(
                                    document.querySelectorAll<HTMLElement>(
                                      "#settings-search-results button",
                                    ),
                                  );
                                  const i = items.indexOf(e.currentTarget);
                                  if (e.key === "ArrowDown") {
                                    e.preventDefault();
                                    items[i + 1]?.focus();
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault();
                                    (items[i - 1] ?? searchRef.current)?.focus();
                                  }
                                }}
                              >
                                <span className="sd-result-label">{r.label}</span>
                                <span className="sd-result-trail">
                                  {r.trail}
                                  {r.key ? <span className="af-mono"> · {r.key}</span> : null}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : (
                    SETTINGS_GROUPS.map((g) => {
                      const sections = SETTINGS_SECTIONS.filter((s) => s.group === g && visible(s));
                      if (sections.length === 0) return null;
                      return (
                        <div key={g} className="sd-nav-group">
                          <h3 className="sd-nav-heading" id={`sd-group-${g}`}>
                            {g}
                          </h3>
                          <ul aria-labelledby={`sd-group-${g}`}>
                            {sections.map((s) => {
                              const current = section?.id === s.id;
                              return (
                                <li key={s.id}>
                                  <SettingsLink
                                    to={s.id}
                                    className="sd-nav-link"
                                    aria-current={current ? "page" : undefined}
                                  >
                                    {ICONS[s.id]}
                                    <span className="sd-nav-label">{s.label}</span>
                                    {narrow ? (
                                      <ChevronRight
                                        size={14}
                                        aria-hidden="true"
                                        className="subtle sd-nav-chevron"
                                      />
                                    ) : null}
                                  </SettingsLink>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })
                  )}
                </div>
              </nav>
            ) : null}
            {showContent && section ? (
              <div
                className="sd-content"
                ref={contentRef}
                key={`${ctx.slug}:${section.id}:${itemKey}`}
              >
                <div className="sd-content-inner">
                  <h3 className="sd-section-title">{section.label}</h3>
                  <p className="sd-section-summary">{section.summary}</p>
                  {allowed ? (
                    <Panel id={section.id} item={loc?.item ?? []} />
                  ) : (
                    <div className="sd-denied" role="status">
                      <p className="sd-row-label">
                        You can&apos;t open {section.label} as {ROLE_LABELS[ctx.role]}
                      </p>
                      <p className="sd-row-hint">
                        {section.label} is available to roles with the “{section.capability}”
                        permission in {ctx.org?.name}. Ask an owner or admin for access. Your other
                        settings are still available.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
          {nav.guard ? (
            <div className="sd-guard-layer">
              <div
                ref={guardRef}
                className="sd-guard"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="sd-guard-title"
                aria-describedby="sd-guard-text"
              >
                <h3 id="sd-guard-title" className="sd-guard-title">
                  Save your changes?
                </h3>
                <p id="sd-guard-text" className="sd-row-hint">
                  {nav.guard.label} {nav.guard.label.includes(",") ? "have" : "has"} unsaved changes
                  in {ctx.org?.name}. They are not kept if you leave without saving.
                </p>
                <div className="sd-guard-actions">
                  <Button variant="ghost" onClick={nav.guard.keep}>
                    Keep editing
                  </Button>
                  <Button variant="secondary" onClick={nav.guard.discard}>
                    Discard
                  </Button>
                  <Button variant="primary" data-guard-save="" onClick={nav.guard.save}>
                    Save
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
