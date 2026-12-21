"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, FolderPlus, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  Button,
  DataTable,
  EmptyState,
  SelectField,
  TextField,
  buttonProps,
} from "@agentforge/ui/react";
import type { FixtureProject, ProjectStatus } from "@/fixtures/workspace";
import { formatDate } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { withPreview, type PreviewParams } from "@/lib/preview";
import { StatusBadge } from "./StatusBadge";

type SortKey = "name" | "owner" | "updatedAt";
type StatusFilter = "all" | ProjectStatus;

export function ProjectsTable({
  projects,
  preview,
}: {
  projects: readonly FixtureProject[];
  preview: PreviewParams;
}) {
  const pageSize = usePrefs()["tables.defaultPageSize"];
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "updatedAt", dir: "desc" });
  const [page, setPage] = useState(0);

  if (projects.length === 0) {
    return (
      <EmptyState
        icon={<FolderPlus size={22} />}
        title="No projects yet"
        actions={
          <Link
            href={withPreview("/projects/new", preview)}
            {...buttonProps({ variant: "primary" })}
            style={{ color: "var(--af-color-on-accent)" }}
          >
            New project
          </Link>
        }
      >
        Projects you create or are invited to appear here.
      </EmptyState>
    );
  }

  const needle = query.trim().toLowerCase();
  const filtered = projects
    .filter((project) => status === "all" || project.status === status)
    .filter(
      (project) =>
        !needle ||
        project.name.toLowerCase().includes(needle) ||
        project.slug.includes(needle) ||
        project.owner.toLowerCase().includes(needle),
    )
    .sort((a, b) => {
      const direction = sort.dir === "asc" ? 1 : -1;
      return a[sort.key].localeCompare(b[sort.key]) * direction;
    });

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pageCount - 1);
  const rows = filtered.slice(current * pageSize, current * pageSize + pageSize);
  const first = filtered.length === 0 ? 0 : current * pageSize + 1;
  const last = current * pageSize + rows.length;

  function toggleSort(key: SortKey) {
    setPage(0);
    setSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "updatedAt" ? "desc" : "asc" },
    );
  }

  // A render function, not a component, so the sort button keeps keyboard focus across re-renders.
  function sortHeader(k: SortKey, children: string) {
    const active = sort.key === k;
    const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th key={k} scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          onClick={() => toggleSort(k)}
          className="af-focusable"
          style={{
            all: "unset",
            display: "inline-flex",
            alignItems: "center",
            gap: "0.375rem",
            minHeight: "1.75rem",
            cursor: "pointer",
            borderRadius: "var(--af-radius-sm)",
          }}
        >
          {children}
          <Icon size={13} aria-hidden="true" />
        </button>
      </th>
    );
  }

  return (
    <div>
      <div className="toolbar">
        <div style={{ flex: "1 1 16rem", maxWidth: "24rem" }}>
          <TextField
            label="Search projects"
            type="search"
            value={query}
            placeholder="Name, slug or owner"
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            autoComplete="off"
          />
        </div>
        <div style={{ width: "12rem" }}>
          <SelectField
            label="Status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as StatusFilter);
              setPage(0);
            }}
          >
            <option value="all">All</option>
            <option value="active">Active</option>
            <option value="needs-attention">Needs attention</option>
            <option value="archived">Archived</option>
          </SelectField>
        </div>
        <p className="muted" role="status" style={{ margin: 0, paddingBottom: "0.625rem", marginLeft: "auto" }}>
          <Search size={13} aria-hidden="true" style={{ display: "inline", marginRight: 6 }} />
          {filtered.length} {filtered.length === 1 ? "project" : "projects"}
        </p>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Search size={22} />}
          title="No projects match"
          actions={
            <Button
              variant="secondary"
              onClick={() => {
                setQuery("");
                setStatus("all");
                setPage(0);
              }}
            >
              Clear filters
            </Button>
          }
        >
          Nothing matches the current search and filter. Check the spelling or clear the filters.
        </EmptyState>
      ) : (
        <>
          <DataTable caption="Projects">
            <thead>
              <tr>
                {sortHeader("name", "Name")}
                <th scope="col">Status</th>
                {sortHeader("owner", "Owner")}
                {sortHeader("updatedAt", "Updated")}
              </tr>
            </thead>
            <tbody>
              {rows.map((project) => (
                <tr key={project.id}>
                  <th scope="row" style={{ maxWidth: "26rem", fontWeight: 500 }}>
                    <span className="af-truncate" title={project.name}>
                      {project.name}
                    </span>
                    <span className="af-truncate af-mono subtle" style={{ fontSize: "0.75rem", fontWeight: 400 }}>
                      {project.slug}
                    </span>
                  </th>
                  <td>
                    <StatusBadge status={project.status} />
                  </td>
                  <td style={{ maxWidth: "12rem" }}>
                    <span className="af-truncate" title={project.owner}>
                      {project.owner}
                    </span>
                  </td>
                  <td className="muted" style={{ whiteSpace: "nowrap" }}>
                    {formatDate(project.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>

          <nav
            aria-label="Pagination"
            className="mt-4 flex flex-wrap items-center justify-between gap-3"
          >
            <p className="muted tabular" style={{ margin: 0 }}>
              Showing {first} to {last} of {filtered.length}
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={current >= pageCount - 1}
                onClick={() => setPage(current + 1)}
              >
                Next
              </Button>
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
