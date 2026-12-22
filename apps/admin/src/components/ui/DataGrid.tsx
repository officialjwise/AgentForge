"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  MoreHorizontal,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState, type ReactNode } from "react";
import { EmptyState } from "@agentforge/ui/react";
import { setPref, usePrefs } from "@/lib/prefs";
import { Popover } from "../shell/Popover";
import { StateGate } from "./kit";

export interface GridColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Sort key; a column without one is not sortable. */
  sort?: (row: T) => string | number;
  align?: "start" | "end";
  minWidth?: string;
  nowrap?: boolean;
  /** Columns are hideable by default except the first. */
  hideable?: boolean;
  defaultHidden?: boolean;
}

export interface GridFilter<T> {
  id: string;
  label: string;
  options: readonly { value: string; label: string }[];
  test: (row: T, value: string) => boolean;
}

export interface RowAction {
  label: string;
  onSelect?: () => void;
  href?: string;
  danger?: boolean;
}

interface Props<T> {
  caption: string;
  rows: readonly T[];
  columns: GridColumn<T>[];
  rowKey: (row: T) => string;
  searchText?: (row: T) => string;
  searchPlaceholder?: string;
  filters?: GridFilter<T>[];
  pageSize?: number;
  selection?: { noun: string; actions: (selected: T[], clear: () => void) => ReactNode };
  rowActions?: (row: T) => RowAction[];
  toolbar?: ReactNode;
  empty?: { title: string; body: string };
  initialSort?: { id: string; dir: "asc" | "desc" };
  maxHeight?: string;
  /** Label for StateGate (the ?state= preview states). */
  stateLabel?: string;
  rowTone?: (row: T) => "danger" | "warning" | undefined;
  /** Initial search text, for example from a link. */
  initialQuery?: string;
  /** Initial filter values by filter id, for example from a link. */
  initialFilters?: Record<string, string>;
}

const SIZES = [10, 25, 50];

/**
 * The console's table. Server-side paging, sorting and filtering replace the client logic when the
 * 3C list endpoints exist (cursor pagination); the controls and their accessible behaviour stay.
 */
export function DataGrid<T>({
  caption,
  rows,
  columns,
  rowKey,
  searchText,
  searchPlaceholder = "Search",
  filters = [],
  pageSize = 10,
  selection,
  rowActions,
  toolbar,
  empty = { title: "Nothing to show", body: "There are no records yet." },
  initialSort,
  maxHeight,
  stateLabel,
  rowTone,
  initialQuery,
  initialFilters,
}: Props<T>) {
  const prefs = usePrefs();
  const capId = useId();
  const [q, setQ] = useState(initialQuery ?? "");
  const [filterValues, setFilterValues] = useState<Record<string, string>>(initialFilters ?? {});
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(pageSize);
  const [hidden, setHidden] = useState<Set<string>>(
    () => new Set(columns.filter((c) => c.defaultHidden).map((c) => c.id)),
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const visibleCols = columns.filter((c) => !hidden.has(c.id));
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (needle && searchText && !searchText(r).toLowerCase().includes(needle)) return false;
      for (const f of filters) {
        const v = filterValues[f.id];
        if (v && v !== "__all" && !f.test(r, v)) return false;
      }
      return true;
    });
  }, [rows, q, searchText, filters, filterValues]);

  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const col = columns.find((c) => c.id === sort.id);
    if (!col?.sort) return filtered;
    const key = col.sort;
    return [...filtered].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      const cmp =
        typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sort, columns]);

  const pages = Math.max(1, Math.ceil(sorted.length / size));
  const current = Math.min(page, pages - 1);
  const shown = sorted.slice(current * size, current * size + size);
  const selectedRows = rows.filter((r) => selected.has(rowKey(r)));
  const allOnPage = shown.length > 0 && shown.every((r) => selected.has(rowKey(r)));
  const someOnPage = shown.some((r) => selected.has(rowKey(r)));
  const activeFilters =
    Object.values(filterValues).filter((v) => v && v !== "__all").length + (q ? 1 : 0);

  const toggleSort = (id: string) => {
    setSort((s) =>
      !s || s.id !== id ? { id, dir: "asc" } : s.dir === "asc" ? { id, dir: "desc" } : null,
    );
    setPage(0);
  };
  const clearSel = () => setSelected(new Set());

  return (
    <div className="grid" data-density={prefs["ui.density"]}>
      {searchText || filters.length || toolbar || columns.length > 3 ? (
        <div className="grid-toolbar">
          {searchText ? (
            <label className="grid-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={q}
                placeholder={searchPlaceholder}
                aria-label={`Search ${caption.toLowerCase()}`}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(0);
                }}
              />
            </label>
          ) : null}
          {filters.map((f) => (
            <label key={f.id} className="grid-filter">
              <span className="af-sr-only">{f.label}</span>
              <select
                value={filterValues[f.id] ?? "__all"}
                onChange={(e) => {
                  setFilterValues((v) => ({ ...v, [f.id]: e.target.value }));
                  setPage(0);
                }}
                aria-label={f.label}
              >
                <option value="__all">{f.label}: all</option>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {f.label}: {o.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {activeFilters ? (
            <button
              type="button"
              className="grid-clear"
              onClick={() => {
                setQ("");
                setFilterValues({});
                setPage(0);
              }}
            >
              <X size={13} aria-hidden="true" /> Clear
            </button>
          ) : null}
          <span className="grid-toolbar-spacer" />
          {toolbar}
          <Popover
            label="View options for this table"
            panelLabel="View options"
            triggerClassName="grid-tool"
            trigger={
              <>
                <Columns3 size={14} aria-hidden="true" />
                <span className="grid-tool-label">View</span>
              </>
            }
            fixed
          >
            {() => (
              <div className="grid-menu">
                <p className="popover-title">Columns</p>
                {columns.map((c, i) => {
                  const locked = c.hideable === false || i === 0;
                  return (
                    <label key={c.id} className="menu-check">
                      <input
                        type="checkbox"
                        data-menu-item
                        checked={!hidden.has(c.id)}
                        disabled={locked}
                        onChange={() =>
                          setHidden((h) => {
                            const n = new Set(h);
                            if (n.has(c.id)) n.delete(c.id);
                            else n.add(c.id);
                            return n;
                          })
                        }
                      />
                      {c.header}
                    </label>
                  );
                })}
                <div className="menu-sep" />
                <p className="popover-title">Row density</p>
                {(["comfortable", "compact"] as const).map((d) => (
                  <label key={d} className="menu-check">
                    <input
                      type="radio"
                      name={`${capId}-density`}
                      data-menu-item
                      checked={prefs["ui.density"] === d}
                      onChange={() => setPref("ui.density", d)}
                    />
                    {d === "comfortable" ? "Comfortable" : "Compact"}
                  </label>
                ))}
              </div>
            )}
          </Popover>
        </div>
      ) : null}

      {selection && selected.size > 0 ? (
        <div className="grid-bulk" role="region" aria-label="Selection actions">
          <span className="tabular">
            {selected.size} {selection.noun}
            {selected.size === 1 ? "" : "s"} selected
          </span>
          <span className="actions">{selection.actions(selectedRows, clearSel)}</span>
          <button type="button" className="grid-clear" onClick={clearSel}>
            Clear selection
          </button>
        </div>
      ) : null}

      <StateGate
        label={stateLabel ?? caption.toLowerCase()}
        emptyTitle={empty.title}
        emptyBody={empty.body}
      >
        {shown.length === 0 ? (
          <EmptyState
            title={rows.length === 0 ? empty.title : "No matching records"}
            headingLevel={3}
          >
            {rows.length === 0 ? empty.body : "Change the search or clear a filter."}
          </EmptyState>
        ) : (
          <div
            className="grid-wrap"
            role="region"
            aria-labelledby={capId}
            tabIndex={0}
            style={maxHeight ? { maxHeight } : undefined}
          >
            <table className="grid-table">
              <caption id={capId} className="af-sr-only">
                {caption}
              </caption>
              <thead>
                <tr>
                  {selection ? (
                    <th scope="col" className="grid-check">
                      <input
                        type="checkbox"
                        aria-label={`Select all ${selection.noun}s on this page`}
                        checked={allOnPage}
                        ref={(el) => {
                          if (el) el.indeterminate = !allOnPage && someOnPage;
                        }}
                        onChange={() =>
                          setSelected((sel) => {
                            const n = new Set(sel);
                            for (const r of shown) {
                              if (allOnPage) n.delete(rowKey(r));
                              else n.add(rowKey(r));
                            }
                            return n;
                          })
                        }
                      />
                    </th>
                  ) : null}
                  {visibleCols.map((c) => {
                    const dir = sort?.id === c.id ? sort.dir : null;
                    return (
                      <th
                        key={c.id}
                        scope="col"
                        aria-sort={
                          dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined
                        }
                        data-align={c.align}
                        style={c.minWidth ? { minWidth: c.minWidth } : undefined}
                      >
                        {c.sort ? (
                          <button
                            type="button"
                            className="grid-sort"
                            onClick={() => toggleSort(c.id)}
                          >
                            {c.header}
                            {dir === "asc" ? (
                              <ArrowUp size={12} aria-hidden="true" />
                            ) : dir === "desc" ? (
                              <ArrowDown size={12} aria-hidden="true" />
                            ) : (
                              <ArrowUpDown
                                size={12}
                                aria-hidden="true"
                                className="grid-sort-idle"
                              />
                            )}
                          </button>
                        ) : (
                          c.header
                        )}
                      </th>
                    );
                  })}
                  {rowActions ? (
                    <th scope="col" className="grid-actions">
                      <span className="af-sr-only">Actions</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const key = rowKey(r);
                  const acts = rowActions?.(r) ?? [];
                  return (
                    <tr
                      key={key}
                      aria-selected={selection ? selected.has(key) : undefined}
                      data-tone={rowTone?.(r)}
                    >
                      {selection ? (
                        <td className="grid-check">
                          <input
                            type="checkbox"
                            aria-label={`Select ${selection.noun} ${key}`}
                            checked={selected.has(key)}
                            onChange={() =>
                              setSelected((sel) => {
                                const n = new Set(sel);
                                if (n.has(key)) n.delete(key);
                                else n.add(key);
                                return n;
                              })
                            }
                          />
                        </td>
                      ) : null}
                      {visibleCols.map((c) => (
                        <td
                          key={c.id}
                          data-align={c.align}
                          data-nowrap={c.nowrap ? "true" : undefined}
                        >
                          {c.cell(r)}
                        </td>
                      ))}
                      {rowActions ? (
                        <td className="grid-actions">
                          {acts.length ? (
                            <Popover
                              label={`Actions for ${key}`}
                              panelLabel={`Actions for ${key}`}
                              triggerClassName="icon-button icon-button-sm"
                              trigger={<MoreHorizontal size={16} aria-hidden="true" />}
                              fixed
                            >
                              {(close) => (
                                <div className="grid-menu" role="menu">
                                  {acts.map((a) =>
                                    a.href ? (
                                      <Link
                                        key={a.label}
                                        href={a.href}
                                        className="menu-item"
                                        role="menuitem"
                                        data-menu-item
                                        onClick={close}
                                      >
                                        {a.label}
                                      </Link>
                                    ) : (
                                      <button
                                        key={a.label}
                                        type="button"
                                        className="menu-item"
                                        role="menuitem"
                                        data-menu-item
                                        data-danger={a.danger ? "true" : undefined}
                                        onClick={() => {
                                          close();
                                          a.onSelect?.();
                                        }}
                                      >
                                        {a.label}
                                      </button>
                                    ),
                                  )}
                                </div>
                              )}
                            </Popover>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </StateGate>

      {sorted.length > SIZES[0]! || pages > 1 ? (
        <nav className="grid-footer" aria-label={`${caption} pagination`}>
          <span className="tabular muted">
            {sorted.length === 0 ? 0 : current * size + 1}–
            {Math.min(sorted.length, current * size + size)} of {sorted.length}
          </span>
          <label className="grid-size">
            <span>Rows</span>
            <select
              value={size}
              onChange={(e) => {
                setSize(Number(e.target.value));
                setPage(0);
              }}
              aria-label="Rows per page"
            >
              {SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="actions">
            <button
              type="button"
              className="icon-button icon-button-sm"
              aria-label="Previous page"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <span className="tabular muted" aria-live="polite">
              Page {current + 1} of {pages}
            </span>
            <button
              type="button"
              className="icon-button icon-button-sm"
              aria-label="Next page"
              disabled={current >= pages - 1}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </span>
        </nav>
      ) : null}
    </div>
  );
}
