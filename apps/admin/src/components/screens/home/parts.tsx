"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState, Panel, PanelHeader } from "@agentforge/ui/react";
import { SyntheticTag } from "../../ui/kit";

export interface ListItem {
  key: string;
  title: ReactNode;
  sub?: ReactNode;
  trailing?: ReactNode;
  href?: string;
  tone?: "danger" | "warning" | "accent" | "info" | "neutral";
}

/** A panel holding a short list of linked rows: the dashboards' attention and summary lists. */
export function ListPanel({
  id,
  title,
  description,
  actions,
  items,
  empty,
  synthetic,
}: {
  id: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  items: ListItem[];
  empty: { title: string; body: string };
  synthetic?: boolean;
}) {
  return (
    <Panel aria-labelledby={id}>
      <PanelHeader
        id={id}
        title={title}
        description={description}
        actions={
          synthetic || actions ? (
            <span className="panel-head-tags">
              {synthetic ? <SyntheticTag /> : null}
              {actions}
            </span>
          ) : undefined
        }
      />
      {items.length === 0 ? (
        <EmptyState title={empty.title} headingLevel={3}>
          {empty.body}
        </EmptyState>
      ) : (
        <ul className="row-list" aria-label={title}>
          {items.map((i) => {
            const inner = (
              <>
                {i.tone ? <span className="prio" data-tone={i.tone} aria-hidden="true" /> : null}
                <span className="row-main">
                  <span className="row-title block">{i.title}</span>
                  {i.sub ? <span className="row-sub block">{i.sub}</span> : null}
                </span>
                {i.trailing}
              </>
            );
            return (
              <li key={i.key}>
                {i.href ? (
                  <Link href={i.href} className="row-link">
                    {inner}
                  </Link>
                ) : (
                  <div className="row-link">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** A panel wrapping a chart, with the synthetic label in its header. */
export function ChartPanel({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Panel aria-labelledby={id}>
      <PanelHeader
        id={id}
        title={title}
        description={description}
        actions={
          <span className="panel-head-tags">
            <SyntheticTag />
            {actions}
          </span>
        }
      />
      <div className="chart-body">{children}</div>
    </Panel>
  );
}

export function Meter({
  value,
  max,
  tone,
  label,
}: {
  value: number;
  max: number;
  tone?: "warning" | "danger";
  label: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <span
      className="meter"
      data-tone={tone}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-label={label}
    >
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}
