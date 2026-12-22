"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { Badge, buttonProps, Panel, PanelBody, PanelHeader, Skeleton } from "@agentforge/ui/react";
import { matrixRow, verbsOf } from "@/domain/matrix";
import { panelForPath, panelVisible, type Panel as PanelT } from "@/domain/panels";
import { ROLE_IDS, ROLES } from "@/domain/roles";
import { ADMIN_MODE } from "@/lib/mode";
import {
  actions,
  actorOf,
  PREVIEW_ENABLED,
  usePreviewState,
  type PreviewState,
} from "@/preview/runtime";
import { IntegratedUnavailable } from "../auth/IntegratedUnavailable";
import { Shell } from "@/screens";

export function ConsoleRoot({ children }: { children: ReactNode }) {
  if (ADMIN_MODE !== "fixture-preview" || !PREVIEW_ENABLED) return <IntegratedUnavailable />;
  return <PreviewConsole>{children}</PreviewConsole>;
}

function PreviewConsole({ children }: { children: ReactNode }) {
  const state = usePreviewState();
  const pathname = usePathname();
  if (!state) {
    return (
      <div
        className="app-content"
        role="status"
        aria-busy="true"
        aria-label="Loading the fixture preview"
      >
        <div className="stack">
          <Skeleton width="30%" height={20} />
          <Skeleton width="60%" height={14} />
          <Skeleton width="100%" height={160} />
        </div>
      </div>
    );
  }
  const p = panelForPath(pathname);
  const me = actorOf(state);
  const allowed = !p || panelVisible(me.roles, p.id);
  return (
    <Shell state={state}>{allowed ? children : <AccessDenied panel={p!} state={state} />}</Shell>
  );
}

function AccessDenied({ panel, state }: { panel: PanelT; state: PreviewState }) {
  const me = actorOf(state);
  const pathname = usePathname();
  const recorded = useRef<string | null>(null);
  useEffect(() => {
    const key = `${me.id}:${pathname}`;
    if (recorded.current === key) return;
    recorded.current = key;
    actions.attempt(`Open ${pathname}`, panel.rows[0]!, panel.label);
  }, [me.id, pathname, panel]);
  const holders = ROLE_IDS.filter((r) => panelVisible([r], panel.id));
  return (
    <div className="stack">
      <header>
        <div className="page-eyebrow">
          <Badge tone="danger">Access denied</Badge>
          <span>Simulated refusal · the administration API decides</span>
        </div>
        <h1 className="page-title">You cannot open {panel.label}</h1>
        <p className="page-lede">
          As {me.roles.map((r) => ROLES[r].label).join(", ")}, you hold no permission on the matrix
          rows behind this page. The console refused before loading any data; in an integrated build
          the server returns a typed 403 and this view explains it. Hiding navigation is never the
          control.
        </p>
      </header>
      <Panel className="denied-panel">
        <PanelHeader
          title="Why"
          description={`Panel “${panel.label}” is visible to roles holding any verb on rows ${panel.rows.join(", ")}.`}
        />
        <PanelBody>
          <dl className="kv">
            <dt>Your roles</dt>
            <dd>{me.roles.map((r) => ROLES[r].label).join(", ")}</dd>
            <dt>Roles that can open it</dt>
            <dd>{holders.map((r) => ROLES[r].label).join(", ")}</dd>
            <dt>Rows checked</dt>
            <dd>
              {panel.rows.slice(0, 6).map((row) => (
                <span key={row} className="block">
                  <span className="mono">row {row}</span> · {matrixRow(row).action}
                  {me.roles.every((r) => verbsOf(matrixRow(row).cells[r]).size === 0) ? (
                    <span className="subtle"> — none of your roles</span>
                  ) : null}
                </span>
              ))}
              {panel.rows.length > 6 ? (
                <span className="subtle">and {panel.rows.length - 6} more</span>
              ) : null}
            </dd>
            <dt>Recorded</dt>
            <dd>The attempt is in the audit trail as a denied decision.</dd>
          </dl>
          <div className="actions" style={{ marginTop: "1rem" }}>
            <Link href="/" {...buttonProps({ variant: "primary" })}>
              Go to your overview
            </Link>
            <Link href="/auth/denied" {...buttonProps({ variant: "ghost" })}>
              About access denial
            </Link>
          </div>
        </PanelBody>
      </Panel>
    </div>
  );
}
