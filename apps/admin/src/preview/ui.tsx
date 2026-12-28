"use client";

import { ChevronDown, FlaskConical, RotateCcw } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@agentforge/ui/react";
import { Popover } from "@/components/shell/Popover";
import { toast } from "@/components/ui/Toaster";
import { panel, type PanelId } from "@/domain/panels";
import { ROLES } from "@/domain/roles";
import { PERSONAS } from "./fixtures";
import * as actions from "./store";
import type { PreviewState } from "./store";

/**
 * The fixture preview's own interface: the persona selector, the synthetic-data labels and the
 * preview's copy. It is exported only through ./runtime, which the integrated build replaces with
 * ./disabled, so none of it, not even its text, reaches that bundle (scripts/scan-bundles.mjs and
 * e2e/integrated.spec.ts check this).
 */
export const PREVIEW_COPY = {
  band: "Isolated fixture preview · synthetic data · simulated decisions",
  walkthroughBand: "Isolated fixture preview · synthetic walkthrough · no credential is collected",
  server: "Simulated server response: the administration API (3C) decides on the server.",
} as const;

const DATA_STATES = ["populated", "loading", "empty", "error", "stale", "unavailable"] as const;

function PreviewTools({
  s,
  close,
  pathname,
}: {
  s: PreviewState;
  close: () => void;
  pathname: string;
}) {
  return (
    <div className="preview-tools">
      <p className="popover-title">Preview tools</p>
      <p className="preview-note">
        Choosing a persona selects which synthetic principal the simulated decisions are made for.
        It grants nothing and does not exist in an integrated build.
      </p>
      <div role="menu" aria-label="Preview persona">
        {PERSONAS.map((p) => {
          const principal = s.staff.find((x) => x.id === p.principalId);
          return (
            <button
              key={p.role}
              type="button"
              role="menuitemradio"
              aria-checked={s.personaRole === p.role}
              className="menu-item persona-item"
              data-menu-item
              onClick={() => {
                actions.setPersona(p.role);
                toast({
                  tone: "info",
                  title: `Persona: ${ROLES[p.role].label}`,
                  body: `${principal?.name ?? ""} (synthetic). No authority is granted.`,
                });
                close();
              }}
            >
              <Avatar name={principal?.name ?? ROLES[p.role].label} size="sm" />
              <span className="min-w-0">
                <span className="block font-medium">{ROLES[p.role].label}</span>
                <span className="menu-sub truncate">
                  {principal?.name} · {p.primaryTask}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="menu-sep" />
      <fieldset className="preview-field">
        <legend className="popover-title">Approver pool</legend>
        {(
          [
            ["dual", "Several eligible approvers"],
            ["single_operator", "One administrator (single-operator mode)"],
          ] as const
        ).map(([v, l]) => (
          <label key={v} className="menu-check">
            <input
              type="radio"
              name="approver-pool"
              data-menu-item
              checked={s.pool === v}
              onChange={() => actions.setApproverPool(v)}
            />
            {l}
          </label>
        ))}
      </fieldset>
      <div className="menu-sep" />
      <p className="popover-title">Data state on this page</p>
      <div className="state-links">
        {DATA_STATES.map((st) => (
          <Link
            key={st}
            href={st === "populated" ? pathname : `${pathname}?state=${st}`}
            className="state-link"
            data-menu-item
            onClick={close}
          >
            {st}
          </Link>
        ))}
      </div>
      <div className="menu-sep" />
      <button
        type="button"
        className="menu-item"
        data-menu-item
        onClick={() => {
          actions.resetPreview();
          toast({
            tone: "info",
            title: "Preview data reset",
            body: "Synthetic records restored to the fixture snapshot.",
          });
          close();
        }}
      >
        <RotateCcw size={15} aria-hidden="true" /> Reset preview data
      </button>
    </div>
  );
}

/** The top bar's persona selector. Preview state only: it grants nothing. */
export function PreviewToolsButton({ s, pathname }: { s: PreviewState; pathname: string }) {
  const persona = ROLES[s.personaRole];
  return (
    <Popover
      label={`Preview tools. Persona: ${persona.label}`}
      panelLabel="Preview tools"
      triggerClassName="preview-chip"
      fixed
      trigger={
        <>
          <FlaskConical size={13} aria-hidden="true" />
          <span className="preview-chip-text">{persona.short}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </>
      }
      panelClassName="popover-wide"
    >
      {(close) => <PreviewTools s={s} close={close} pathname={pathname} />}
    </Popover>
  );
}

/**
 * Labels the page's data as synthetic and discloses where real data will come from: the owning
 * service, its phase, the matrix rows behind the page and the test that covers it.
 */
export function SourceChip({ panelId }: { panelId: PanelId }) {
  const p = panel(panelId);
  return (
    <Popover
      label={`Synthetic preview data: source details for ${p.label}`}
      panelLabel="Data source"
      triggerClassName="source-chip"
      align="left"
      trigger={
        <>
          <FlaskConical size={12} aria-hidden="true" /> Synthetic preview
        </>
      }
    >
      {() => (
        <div className="source-panel">
          <p className="popover-title">Data source</p>
          <dl className="kv kv-tight">
            <dt>Data</dt>
            <dd>Synthetic fixtures in this browser</dd>
            <dt>Service</dt>
            <dd>{p.service}</dd>
            <dt>Owning phase</dt>
            <dd className="mono">{p.owningPhase}</dd>
            <dt>Status</dt>
            <dd>
              {p.serviceState === "not_built" ? "Not built" : "Built, not connected"}: the
              integrated build shows this page as unavailable
            </dd>
            <dt>Matrix rows</dt>
            <dd className="mono">{p.rows.join(", ")}</dd>
            <dt>Covered by</dt>
            <dd className="mono">{p.test}</dd>
          </dl>
        </div>
      )}
    </Popover>
  );
}

/** One-line notice for pages whose owning service belongs to a later phase. */
export function ServiceNotice({ panelId, children }: { panelId: PanelId; children?: ReactNode }) {
  const p = panel(panelId);
  return (
    <p className="notice-line" role="note">
      <FlaskConical size={14} aria-hidden="true" />
      <span>
        <strong>Synthetic preview data.</strong> {p.service} ({p.owningPhase}) is not connected: no
        value here is measured and no action reaches a system.{children ? <> {children}</> : null}
      </span>
    </p>
  );
}
