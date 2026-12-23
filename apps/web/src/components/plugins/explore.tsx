"use client";

import {
  ArrowLeft,
  ArrowRight,
  Bot,
  GitPullRequest,
  HardDrive,
  ListFilter,
  Mic,
  SearchX,
  Shapes,
  Sparkles,
  SquarePen,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { Alert, Button, EmptyState } from "@agentforge/ui/react";
import { useViewportBand } from "@/components/workspace/viewport";
import { useOrgContext } from "@/preview/context";
import { usePlugins, type PluginView } from "@/preview/plugins";
import { CATEGORY_LABELS, type PluginCategory, type PluginListing } from "@/preview/plugin-types";
import { AddMenu } from "./AddMenu";
import { PluginMark } from "./PluginMark";
import {
  DirectoryRow,
  PluginName,
  ProviderLine,
  StateBadge,
  YourPluginRow,
  rowState,
  useOffline,
  useRestoreScroll,
  type RowState,
} from "./shared";

/* Filtering ---------------------------------------------------------------------------- */

export type KindFilter = "all" | "connector" | "skill";
export type StateFilter = "any" | "connected" | "not_connected" | "attention" | "added";
export type ScopeFilter = "any" | "read" | "write";

export interface PluginFilters {
  q: string;
  kind: KindFilter;
  category: PluginCategory | "any";
  provider: string;
  state: StateFilter;
  scope: ScopeFilter;
}

export const NO_FILTERS: PluginFilters = {
  q: "",
  kind: "all",
  category: "any",
  provider: "any",
  state: "any",
  scope: "any",
};

export function readFilters(search: URLSearchParams): PluginFilters {
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const v = search.get(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  };
  return {
    q: (search.get("q") ?? "").slice(0, 80),
    kind: pick("type", ["all", "connector", "skill"] as const, "all"),
    category: pick(
      "category",
      ["any", ...(Object.keys(CATEGORY_LABELS) as PluginCategory[])] as const,
      "any",
    ),
    provider: (search.get("provider") ?? "any").slice(0, 40),
    state: pick(
      "state",
      ["any", "connected", "not_connected", "attention", "added"] as const,
      "any",
    ),
    scope: pick("scope", ["any", "read", "write"] as const, "any"),
  };
}

export function filtersActive(f: PluginFilters): boolean {
  return (Object.keys(NO_FILTERS) as (keyof PluginFilters)[]).some((k) => f[k] !== NO_FILTERS[k]);
}

const STATE_MATCH: Record<Exclude<StateFilter, "any">, readonly RowState[]> = {
  connected: ["connected", "paused"],
  not_connected: ["not_connected", "restricted", "requested", "planned"],
  attention: ["attention", "inactive"],
  added: ["added", "inactive"],
};

/** The listings that match, in catalogue order. */
export function filterListings(
  listings: readonly PluginListing[],
  f: PluginFilters,
  stateOf: (l: PluginListing) => RowState,
): PluginListing[] {
  const q = f.q.trim().toLowerCase();
  return listings.filter((l) => {
    if (f.kind !== "all" && l.kind !== f.kind) return false;
    if (f.category !== "any" && l.category !== f.category) return false;
    if (f.provider !== "any" && l.provider !== f.provider) return false;
    if (f.state !== "any" && !STATE_MATCH[f.state].includes(stateOf(l))) return false;
    if (f.scope === "write" && !l.tools.some((t) => t.access === "write")) return false;
    if (f.scope === "read" && l.tools.some((t) => t.access === "write")) return false;
    if (
      q &&
      ![l.name, l.summary, l.publisher ?? "", l.provider, CATEGORY_LABELS[l.category]].some((t) =>
        t.toLowerCase().includes(q),
      )
    )
      return false;
    return true;
  });
}

function useFilters() {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = readFilters(search);
  const set = (patch: Partial<PluginFilters>) => {
    const next = { ...filters, ...patch };
    const params = new URLSearchParams(search);
    const keys: Record<keyof PluginFilters, string> = {
      q: "q",
      kind: "type",
      category: "category",
      provider: "provider",
      state: "state",
      scope: "scope",
    };
    for (const k of Object.keys(keys) as (keyof PluginFilters)[]) {
      if (next[k] === NO_FILTERS[k]) params.delete(keys[k]);
      else params.set(keys[k], String(next[k]));
    }
    const qs = params.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  };
  return { filters, set, clear: () => set(NO_FILTERS) };
}

/* Toolbar ------------------------------------------------------------------------------ */

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "connector", label: "Connectors" },
  { value: "skill", label: "Skills" },
];

function KindSegments({
  value,
  onChange,
}: {
  value: KindFilter;
  onChange: (v: KindFilter) => void;
}) {
  const name = useId();
  return (
    <fieldset className="plugin-segments">
      <legend className="af-sr-only">Show</legend>
      {KIND_OPTIONS.map((o) => (
        <label key={o.value}>
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

function FilterPanel({
  id,
  filters,
  set,
  view,
}: {
  id: string;
  filters: PluginFilters;
  set: (p: Partial<PluginFilters>) => void;
  view: PluginView;
}) {
  const providers = [...new Set(view.catalogue.map((l) => l.provider))].sort();
  const field = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    options: [string, string][],
  ) => {
    const fid = `${id}-${label.replace(/\W+/g, "-").toLowerCase()}`;
    return (
      <div className="af-field plugin-filter-field">
        <label htmlFor={fid} className="af-label">
          {label}
        </label>
        <select
          id={fid}
          className="af-select"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
    );
  };
  return (
    <div id={id} className="plugin-filters" role="group" aria-label="Filters">
      {field(
        "Category",
        filters.category,
        (v) => set({ category: v as PluginFilters["category"] }),
        [["any", "Any category"], ...(Object.entries(CATEGORY_LABELS) as [string, string][])],
      )}
      {field("Provider", filters.provider, (v) => set({ provider: v }), [
        ["any", "Any provider"],
        ...providers.map((p): [string, string] => [p, p]),
      ])}
      {field("Connection", filters.state, (v) => set({ state: v as StateFilter }), [
        ["any", "Any state"],
        ["connected", "Connected"],
        ["not_connected", "Not connected"],
        ["attention", "Needs attention"],
        ["added", "Added"],
      ])}
      {field("Access", filters.scope, (v) => set({ scope: v as ScopeFilter }), [
        ["any", "Any access"],
        ["read", "Reads only"],
        ["write", "Can make changes"],
      ])}
    </div>
  );
}

function Toolbar({
  filters,
  set,
  view,
  filtersOpen,
  setFiltersOpen,
}: {
  filters: PluginFilters;
  set: (p: Partial<PluginFilters>) => void;
  view: PluginView;
  filtersOpen: boolean;
  setFiltersOpen: (v: boolean) => void;
}) {
  const searchId = useId();
  const panelId = useId();
  const active =
    filters.category !== "any" ||
    filters.provider !== "any" ||
    filters.state !== "any" ||
    filters.scope !== "any";
  return (
    <>
      <div className="plugin-toolbar">
        <div className="plugin-search">
          <label htmlFor={searchId} className="af-sr-only">
            Search plugins
          </label>
          <input
            id={searchId}
            type="search"
            className="plugin-search-input"
            placeholder="Search"
            value={filters.q}
            maxLength={80}
            onChange={(e) => set({ q: e.target.value })}
          />
        </div>
        <KindSegments value={filters.kind} onChange={(kind) => set({ kind })} />
        <button
          type="button"
          className="icon-button plugin-filter-toggle"
          aria-label={active ? "Filters (some are on)" : "Filters"}
          data-tip="Filters"
          aria-expanded={filtersOpen}
          aria-controls={panelId}
          data-active={active || undefined}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <ListFilter size={18} aria-hidden="true" />
        </button>
        <AddMenu />
      </div>
      {filtersOpen ? <FilterPanel id={panelId} filters={filters} set={set} view={view} /> : null}
    </>
  );
}

/* States ------------------------------------------------------------------------------- */

function OfflineNotice() {
  return (
    <Alert tone="warning" title="You're offline">
      This list is what was loaded before. Connecting, adding and requesting access need a
      connection.
    </Alert>
  );
}

function RestrictedNotice({ view }: { view: PluginView }) {
  const ctx = useOrgContext();
  if (ctx.can("integrations.manage")) return null;
  const connectors = view.catalogue.filter(
    (l) => l.kind === "connector" && l.availability === "available",
  );
  const restricted = connectors.filter((l) => !view.mayConnect(l.id)).length;
  if (!restricted) return null;
  return (
    <p className="plugin-note">
      Your workspace approves the connectors members can use. {restricted} of {connectors.length}{" "}
      here need an owner or admin to approve them: open one to request access.
    </p>
  );
}

/* Explore ------------------------------------------------------------------------------ */

function ExploreHead({ tab }: { tab: "artifacts" | "plugins" }) {
  const ctx = useOrgContext();
  return (
    <header className="explore-head">
      <h1 className="explore-title">Explore</h1>
      <span className="explore-divider" aria-hidden="true" />
      <nav aria-label="Explore" className="explore-tabs">
        <Link href={ctx.href("artifacts")} aria-current={tab === "artifacts" ? "page" : undefined}>
          Artifacts
        </Link>
        <Link href={ctx.href("plugins")} aria-current={tab === "plugins" ? "page" : undefined}>
          Plugins
        </Link>
      </nav>
    </header>
  );
}

function FeatureCards() {
  const ctx = useOrgContext();
  const cards: { href: string; label: string; detail: string; icon: ReactNode; show: boolean }[] = [
    {
      href: ctx.href("tasks/new"),
      label: "New task",
      detail: "Describe the work",
      icon: <SquarePen size={18} />,
      show: ctx.can("tasks.create"),
    },
    {
      href: ctx.href("agents"),
      label: "Agents",
      detail: "Who does what",
      icon: <Bot size={18} />,
      show: ctx.can("workspace.view"),
    },
    {
      href: ctx.href("reviews"),
      label: "Reviews",
      detail: "Approve changes",
      icon: <GitPullRequest size={18} />,
      show: ctx.can("workspace.view"),
    },
  ];
  return (
    <div className="explore-features">
      <section aria-labelledby="explore-features-title">
        <h2 id="explore-features-title" className="explore-label">
          AgentForge features
        </h2>
        <ul className="feature-cards">
          {cards
            .filter((c) => c.show)
            .map((c) => (
              <li key={c.label}>
                <Link href={c.href} className="feature-card">
                  <span className="feature-card-icon" aria-hidden="true">
                    {c.icon}
                  </span>
                  <span className="feature-card-label">{c.label}</span>
                  <span className="feature-card-detail">{c.detail}</span>
                </Link>
              </li>
            ))}
        </ul>
      </section>
      <section aria-labelledby="explore-apps-title">
        <h2 id="explore-apps-title" className="explore-label">
          Apps and extensions
        </h2>
        <p className="explore-apps-note">
          The Forge CLI, the editor extension and the desktop IDE are not released yet. They appear
          here with their downloads once they are.
        </p>
      </section>
    </div>
  );
}

function SectionHead({
  id,
  title,
  href,
  more = "Show all",
}: {
  id: string;
  title: string;
  href?: string;
  more?: string;
}) {
  return (
    <div className="plugin-section-head">
      <h2 id={id} className="plugin-section-title">
        {title}
      </h2>
      {href ? (
        <Link href={href} className="plugin-show-all">
          {more} <ArrowRight size={15} aria-hidden="true" />
          <span className="af-sr-only">: {title.toLowerCase()}</span>
        </Link>
      ) : null}
    </div>
  );
}

function Results({
  list,
  offline,
  onClear,
}: {
  list: PluginListing[];
  offline: boolean;
  onClear: () => void;
}) {
  if (!list.length)
    return (
      <EmptyState icon={<SearchX size={22} />} title="No plugins match" headingLevel={2}>
        Try another word, or clear the filters.
        <span className="block" style={{ marginTop: "0.75rem" }}>
          <Button variant="secondary" size="sm" onClick={onClear}>
            Clear search and filters
          </Button>
        </span>
      </EmptyState>
    );
  return (
    <section aria-labelledby="plugin-results-title">
      <SectionHead
        id="plugin-results-title"
        title={`${list.length} ${list.length === 1 ? "result" : "results"}`}
      />
      <ul className="plugin-grid" aria-labelledby="plugin-results-title">
        {list.map((l) => (
          <DirectoryRow key={l.id} listing={l} offline={offline} />
        ))}
      </ul>
    </section>
  );
}

/** Explore with Plugins active (the sidebar's Plugins shortcut). A phone gets the Plugins home. */
export function PluginsExplore() {
  const band = useViewportBand();
  const view = usePlugins();
  return band === "phone" ? (
    <PluginsHomeMobile key={view.orgId} />
  ) : (
    <ExploreDesktop key={view.orgId} />
  );
}

function ExploreDesktop() {
  const ctx = useOrgContext();
  const view = usePlugins();
  const offline = useOffline();
  const { filters, set, clear } = useFilters();
  const [filtersOpen, setFiltersOpen] = useState(
    filters.category !== "any" ||
      filters.provider !== "any" ||
      filters.state !== "any" ||
      filters.scope !== "any",
  );
  useRestoreScroll(view.orgId);
  const stateOf = (l: PluginListing) => rowState(view, l);
  const mine = view.catalogue.filter((l) => view.isMine(l.id));
  const featured = view.catalogue.filter((l) => l.featured && !view.isMine(l.id));
  const searching = filtersActive(filters);
  return (
    <div className="explore">
      <ExploreHead tab="plugins" />
      <FeatureCards />
      <Toolbar
        filters={filters}
        set={set}
        view={view}
        filtersOpen={filtersOpen}
        setFiltersOpen={setFiltersOpen}
      />
      {offline ? <OfflineNotice /> : null}
      <RestrictedNotice view={view} />
      {searching ? (
        <Results
          list={filterListings(view.catalogue, filters, stateOf)}
          offline={offline}
          onClear={clear}
        />
      ) : (
        <>
          <section aria-labelledby="your-plugins-title" className="plugin-section">
            <SectionHead
              id="your-plugins-title"
              title="Your plugins"
              href={mine.length ? ctx.href("plugins/directory?state=connected") : undefined}
            />
            {mine.length ? (
              <ul className="plugin-list" aria-labelledby="your-plugins-title">
                {mine.map((l) => (
                  <YourPluginRow key={l.id} listing={l} />
                ))}
              </ul>
            ) : (
              <p className="plugin-note">
                Nothing connected in {ctx.org?.name ?? "this workspace"} yet. Connect a plugin
                below, or add a skill.
              </p>
            )}
          </section>
          <section aria-labelledby="featured-title" className="plugin-section">
            <SectionHead
              id="featured-title"
              title="Featured plugins"
              href={ctx.href("plugins/directory")}
            />
            <p className="plugin-section-sub">
              Chosen by the AgentForge team. Nothing here is ranked by use.
            </p>
            <ul className="plugin-grid" aria-labelledby="featured-title">
              {featured.map((l) => (
                <DirectoryRow key={l.id} listing={l} offline={offline} />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

/* Artifacts tab -------------------------------------------------------------------------- */

export function ArtifactsExplore() {
  return (
    <div className="explore">
      <ExploreHead tab="artifacts" />
      <EmptyState icon={<Shapes size={22} />} title="No artifacts to explore yet" headingLevel={2}>
        Designs, specifications and previews that agents produce will be listed here once artifacts
        are available. Plugins are ready to look at now.
      </EmptyState>
    </div>
  );
}

/* Directory ---------------------------------------------------------------------------- */

export function PluginDirectory() {
  const ctx = useOrgContext();
  const view = usePlugins();
  const offline = useOffline();
  const band = useViewportBand();
  const { filters, set, clear } = useFilters();
  useRestoreScroll(view.orgId);
  const list = filterListings(view.catalogue, filters, (l) => rowState(view, l));
  return (
    <div className="explore" key={view.orgId}>
      <div className="plugin-back-row">
        <Link href={ctx.href("plugins")} className="plugin-back">
          <ArrowLeft size={16} aria-hidden="true" /> Plugins
        </Link>
      </div>
      <h1 className="plugin-page-title">Plugin directory</h1>
      <p className="plugin-section-sub">
        Every plugin AgentForge lists. Your workspace decides which connectors members may use.
      </p>
      <Toolbar
        filters={filters}
        set={set}
        view={view}
        filtersOpen={band !== "phone"}
        setFiltersOpen={() => undefined}
      />
      {offline ? <OfflineNotice /> : null}
      <RestrictedNotice view={view} />
      {list.length ? (
        <ul className="plugin-grid" aria-label="Plugins">
          {list.map((l) => (
            <DirectoryRow key={l.id} listing={l} offline={offline} />
          ))}
        </ul>
      ) : (
        <Results list={[]} offline={offline} onClear={clear} />
      )}
    </div>
  );
}

/* Mobile Plugins home -------------------------------------------------------------------- */

function GroupRow({
  icon,
  title,
  detail,
  href,
  end,
}: {
  icon: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  href?: string;
  end?: ReactNode;
}) {
  const body = (
    <>
      <span className="group-row-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="group-row-text">
        <span className="group-row-title">{title}</span>
        {detail ? <span className="group-row-detail">{detail}</span> : null}
      </span>
      {end}
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className="group-row" data-link>
          {body}
        </Link>
      ) : (
        <div className="group-row">{body}</div>
      )}
    </li>
  );
}

/** Uses per plugin in this workspace's activity history (the only use data the preview has). */
function usesOf(view: PluginView): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of view.slice.activity) m.set(a.pluginId, (m.get(a.pluginId) ?? 0) + 1);
  return m;
}

/** Plugins the workspace allows that fit what is already here, never connected by this list. */
export function discoverySuggestions(view: PluginView, hasRepositories: boolean): PluginListing[] {
  return view.catalogue
    .filter((l) => l.kind === "connector" && l.availability === "available")
    .filter((l) => !view.isMine(l.id) && view.mayConnect(l.id))
    .filter((l) => (l.id === "github" ? hasRepositories : true))
    .slice(0, 3);
}

function PluginsHomeMobile() {
  const ctx = useOrgContext();
  const view = usePlugins();
  const offline = useOffline();
  const { filters, set, clear } = useFilters();
  const searchId = useId();
  useRestoreScroll(view.orgId);
  const mine = view.catalogue.filter((l) => view.isMine(l.id));
  const uses = usesOf(view);
  const used = mine
    .filter((l) => uses.get(l.id))
    .sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0));
  const suggestions = discoverySuggestions(view, ctx.scoped.repositories.length > 0);
  const searching = filtersActive(filters);
  const rowFor = (l: PluginListing) => (
    <GroupRow
      key={l.id}
      icon={<PluginMark listing={l} size={32} />}
      title={<PluginName listing={l} />}
      detail={<ProviderLine listing={l} />}
      href={ctx.href(`plugins/${l.id}`)}
      end={rowState(view, l) === "attention" ? <StateBadge state="attention" /> : null}
    />
  );
  return (
    <div className="plugins-mobile">
      <header className="plugins-mobile-head">
        <Link href={ctx.href("")} className="icon-button" aria-label="Back to home">
          <ArrowLeft size={20} aria-hidden="true" />
        </Link>
        <h1 className="plugins-mobile-title">Plugins</h1>
        <AddMenu variant="plus" directoryShortcut />
      </header>
      <div className="plugins-mobile-search">
        <label htmlFor={searchId} className="af-sr-only">
          Search plugins
        </label>
        <input
          id={searchId}
          type="search"
          className="plugin-search-input"
          placeholder="Search plugins"
          value={filters.q}
          maxLength={80}
          onChange={(e) => set({ q: e.target.value })}
        />
      </div>
      <KindSegments value={filters.kind} onChange={(kind) => set({ kind })} />
      {offline ? <OfflineNotice /> : null}
      {searching ? (
        <Results
          list={filterListings(view.catalogue, filters, (l) => rowState(view, l))}
          offline={offline}
          onClear={clear}
        />
      ) : (
        <>
          <section aria-labelledby="m-device" className="group">
            <h2 id="m-device" className="group-title">
              On this device
            </h2>
            <ul className="group-list">
              <GroupRow
                icon={<HardDrive size={18} />}
                title="Files and terminal"
                detail="Need the Forge CLI or desktop IDE, which are not released yet."
              />
              <GroupRow
                icon={<Mic size={18} />}
                title="Microphone"
                detail="Used for voice input only after you press the microphone button. Never on its own."
              />
            </ul>
          </section>
          <section aria-labelledby="m-discovery" className="group">
            <h2 id="m-discovery" className="group-title">
              Connector discovery
            </h2>
            <ul className="group-list">
              {suggestions.length ? (
                suggestions.map((l) => (
                  <GroupRow
                    key={l.id}
                    icon={<PluginMark listing={l} size={32} />}
                    title={l.name}
                    detail={l.summary}
                    href={ctx.href(`plugins/${l.id}`)}
                    end={<Sparkles size={15} aria-hidden="true" className="subtle" />}
                  />
                ))
              ) : (
                <GroupRow
                  icon={<Sparkles size={18} />}
                  title="No suggestions"
                  detail="Nothing else your workspace allows fits what's here."
                />
              )}
            </ul>
            <p className="group-foot">
              Suggests only what your workspace allows. Nothing is connected until you choose to.
            </p>
          </section>
          <section aria-labelledby="m-mine" className="group">
            <h2 id="m-mine" className="group-title">
              Your plugins
            </h2>
            <ul className="group-list">
              {mine.length ? (
                mine.map(rowFor)
              ) : (
                <GroupRow
                  icon={<Shapes size={18} />}
                  title="Nothing yet"
                  detail="Connect a plugin or add a skill."
                />
              )}
            </ul>
          </section>
          <section aria-labelledby="m-used" className="group">
            <div className="group-head">
              <h2 id="m-used" className="group-title">
                Most used
              </h2>
              <Link href={ctx.href("plugins/directory")} className="plugin-show-all">
                View all<span className="af-sr-only"> plugins</span>
              </Link>
            </div>
            <ul className="group-list">
              {used.length ? (
                used.slice(0, 4).map(rowFor)
              ) : (
                <GroupRow
                  icon={<Sparkles size={18} />}
                  title="Nothing used here yet"
                  detail="Plugins you use in this workspace appear here."
                />
              )}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
