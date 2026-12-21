"use client";

import { Lock, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge, DataTable, EmptyState, Panel, PanelBody, PanelHeader, SelectField, TextField } from "@agentforge/ui/react";
import { effectiveValue, PROTECTED_CONTROLS, type ConfigEntry } from "@/domain/config";
import { matrixRow } from "@/domain/matrix";
import { ROLES } from "@/domain/roles";
import { usePreviewState } from "@/preview/runtime";
import { ClassChip, PageHeader, StateGate } from "../../ui/kit";

export function displayValue(e: ConfigEntry): string {
  if (e.type === "secret") return "•••• write or rotate only";
  const v = effectiveValue(e);
  if (v === null) return e.openDecision ? `Not set (${e.openDecision})` : "Unset";
  return `${v}${e.unit && e.type === "integer" ? ` ${e.unit}` : ""}`;
}

export function sourceText(e: ConfigEntry): string {
  return { default: "Built-in safe default", platform: "Platform revision", environment: "Environment override", unset: "No value (owner decision)" }[e.source];
}

function classesFor(e: ConfigEntry): string[] {
  const rows = [e.tightenRow, e.broadenRow, e.row].filter((r): r is number => typeof r === "number");
  return Array.from(new Set(rows.map((r) => matrixRow(r).cls)));
}

export function ConfigList() {
  const s = usePreviewState();
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("any");
  if (!s) return null;
  const groups = Array.from(new Set(s.config.map((c) => c.group)));
  const rows = s.config.filter((c) => (group === "any" || c.group === group) && `${c.key} ${c.description}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="stack">
      <PageHeader
        panelId="configuration"
        title="Configuration"
        lede="Every configurable behaviour has a stable namespaced key, one owner, a safe default and a governed change path. Changes become new revisions; nothing is edited in place and history is never rewritten."
      />
      <Panel aria-labelledby="cfg">
        <PanelHeader id="cfg" title="Registry" description={`${s.config.length} keys in the fixture registry. The real registry contract is 3A's; administration is 3C's.`} />
        <div className="toolbar" style={{ padding: "0 var(--af-panel-padding) var(--af-space-4)" }}>
          <TextField label="Search keys" type="search" placeholder="e.g. egress, admission, flags" value={q} onChange={(e) => setQ(e.target.value)} />
          <SelectField label="Group" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="any">All groups</option>
            {groups.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </SelectField>
        </div>
        <StateGate label="the configuration registry" emptyTitle="No keys registered" emptyBody="Modules register their keys as they ship.">
          {rows.length === 0 ? (
            <EmptyState title="No key matches" headingLevel={3}>Try a shorter search, or another group.</EmptyState>
          ) : (
            <DataTable caption="Configuration keys">
              <thead>
                <tr>
                  <th scope="col">Key</th>
                  <th scope="col">Effective value</th>
                  <th scope="col">Source</th>
                  <th scope="col">Owner</th>
                  <th scope="col">Change path</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.key}>
                    <td style={{ minWidth: "16rem" }}>
                      <Link href={`/configuration/${encodeURIComponent(c.key)}`} className="mono break-anywhere">{c.key}</Link>
                      <span className="block subtle clamp-2" style={{ fontSize: "var(--af-text-xs)" }}>{c.description}</span>
                    </td>
                    <td className="mono" style={{ fontSize: "var(--af-text-xs)" }}>
                      {c.lock ? <Lock size={12} aria-label="Locked" style={{ display: "inline", marginRight: 4 }} /> : null}
                      {displayValue(c)}
                    </td>
                    <td>{sourceText(c)}</td>
                    <td>{ROLES[c.ownerRole].short}</td>
                    <td>
                      <span className="chip-list">
                        {c.lock ? <Badge tone="neutral">locked</Badge> : classesFor(c).length ? classesFor(c).map((cls) => <ClassChip key={cls} cls={cls} />) : <Badge tone="neutral">no matrix row</Badge>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </StateGate>
      </Panel>

      <Panel aria-labelledby="protected">
        <PanelHeader id="protected" title="Protected controls" description="Fixed safety rules, not settings. No key, role or approval can switch them off." />
        <PanelBody>
          <ul className="grid-3" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {PROTECTED_CONTROLS.map((p) => (
              <li key={p.id} className="flex gap-3">
                <ShieldCheck size={18} aria-hidden="true" style={{ flex: "none", color: "var(--af-color-success)" }} />
                <span>
                  <span className="block font-medium">{p.label}</span>
                  <span className="block muted" style={{ fontSize: "var(--af-text-xs)" }}>{p.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </PanelBody>
      </Panel>
    </div>
  );
}
