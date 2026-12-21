"use client";

import { Lock, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Badge, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { effectiveValue, PROTECTED_CONTROLS, type ConfigEntry } from "@/domain/config";
import { matrixRow } from "@/domain/matrix";
import { ROLES } from "@/domain/roles";
import { usePreviewState } from "@/preview/runtime";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { ClassChip, PageHeader } from "../../ui/kit";

export function displayValue(e: ConfigEntry): string {
  if (e.type === "secret") return "•••• write or rotate only";
  const v = effectiveValue(e);
  if (v === null) return e.openDecision ? `Not set (${e.openDecision})` : "Unset";
  return `${v}${e.unit && e.type === "integer" ? ` ${e.unit}` : ""}`;
}

export function sourceText(e: ConfigEntry): string {
  return {
    default: "Built-in safe default",
    platform: "Platform revision",
    environment: "Environment override",
    unset: "No value (owner decision)",
  }[e.source];
}

function classesFor(e: ConfigEntry): string[] {
  const rows = [e.tightenRow, e.broadenRow, e.row].filter(
    (r): r is number => typeof r === "number",
  );
  return Array.from(new Set(rows.map((r) => matrixRow(r).cls)));
}

export function ConfigList() {
  const s = usePreviewState();
  const params = useSearchParams();
  if (!s) return null;
  const groups = Array.from(new Set(s.config.map((c) => c.group)));
  const columns: GridColumn<ConfigEntry>[] = [
    {
      id: "key",
      header: "Key",
      minWidth: "18rem",
      sort: (c) => c.key,
      cell: (c) => (
        <span className="block">
          <Link
            href={`/configuration/${encodeURIComponent(c.key)}`}
            className="mono break-anywhere"
          >
            {c.key}
          </Link>
          <span className="block subtle clamp-2" style={{ fontSize: "var(--af-text-xs)" }}>
            {c.description}
          </span>
        </span>
      ),
    },
    {
      id: "value",
      header: "Effective value",
      sort: (c) => displayValue(c),
      cell: (c) => (
        <span className="mono" style={{ fontSize: "var(--af-text-xs)" }}>
          {c.lock ? (
            <Lock size={12} aria-label="Locked" style={{ display: "inline", marginRight: 4 }} />
          ) : null}
          {displayValue(c)}
        </span>
      ),
    },
    {
      id: "group",
      header: "Group",
      sort: (c) => c.group,
      defaultHidden: true,
      cell: (c) => c.group,
      nowrap: true,
    },
    { id: "source", header: "Source", sort: (c) => c.source, cell: (c) => sourceText(c) },
    {
      id: "owner",
      header: "Owner",
      sort: (c) => ROLES[c.ownerRole].short,
      cell: (c) => ROLES[c.ownerRole].short,
      nowrap: true,
    },
    {
      id: "path",
      header: "Change path",
      cell: (c) => (
        <span className="chip-list">
          {c.lock ? (
            <Badge tone="neutral">locked</Badge>
          ) : classesFor(c).length ? (
            classesFor(c).map((cls) => <ClassChip key={cls} cls={cls} />)
          ) : (
            <Badge tone="neutral">no matrix row</Badge>
          )}
        </span>
      ),
    },
  ];
  return (
    <div className="stack">
      <PageHeader
        panelId="configuration"
        title="Configuration"
        lede="Every configurable behaviour has a stable namespaced key, one owner, a safe default and a governed change path. Changes become new revisions; nothing is edited in place."
      />
      <Panel aria-labelledby="cfg" className="panel-flush">
        <PanelHeader
          id="cfg"
          title="Registry"
          description={`${s.config.length} keys in the fixture registry. The registry contract is 3A's; administration is 3C's.`}
        />
        <DataGrid
          caption="Configuration keys"
          rows={s.config}
          columns={columns}
          rowKey={(c) => c.key}
          initialQuery={params.get("q") ?? undefined}
          searchText={(c) => `${c.key} ${c.description} ${c.group}`}
          searchPlaceholder="Search keys, e.g. egress, admission, flags"
          filters={[
            {
              id: "group",
              label: "Group",
              options: groups.map((g) => ({ value: g, label: g })),
              test: (c, v) => c.group === v,
            },
            {
              id: "source",
              label: "Source",
              options: (["default", "platform", "environment", "unset"] as const).map((v) => ({
                value: v,
                label: v,
              })),
              test: (c, v) => c.source === v,
            },
          ]}
          rowActions={(c) => [
            { label: "Open", href: `/configuration/${encodeURIComponent(c.key)}` },
            {
              label: "Compare revisions",
              href: `/configuration/${encodeURIComponent(c.key)}?tab=compare`,
            },
          ]}
          rowTone={(c) => (c.source === "unset" ? "warning" : undefined)}
          stateLabel="the configuration registry"
          empty={{ title: "No key matches", body: "Try a shorter search, or another group." }}
          pageSize={25}
        />
      </Panel>

      <Panel aria-labelledby="protected">
        <PanelHeader
          id="protected"
          title="Protected controls"
          description="Fixed safety rules, not settings. No key, role or approval can switch them off."
        />
        <PanelBody>
          <ul className="grid-3" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {PROTECTED_CONTROLS.map((p) => (
              <li key={p.id} className="flex gap-3">
                <ShieldCheck
                  size={18}
                  aria-hidden="true"
                  style={{ flex: "none", color: "var(--af-color-success)" }}
                />
                <span>
                  <span className="block font-medium">{p.label}</span>
                  <span className="block muted" style={{ fontSize: "var(--af-text-xs)" }}>
                    {p.detail}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </PanelBody>
      </Panel>
    </div>
  );
}
