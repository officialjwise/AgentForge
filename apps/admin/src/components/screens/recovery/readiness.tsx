"use client";

import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";
import { Badge } from "@agentforge/ui/react";
import { formatDate } from "@/lib/format";
import type { PreviewState } from "@/preview/runtime";

export type Check = {
  label: string;
  state: "ok" | "open" | "unknown";
  detail: string;
  href?: string;
};

/** Production-activation readiness for bootstrap and recovery. Open owner decisions stay open. */
export function readiness(s: PreviewState): Check[] {
  const owners = s.staff.filter((p) => p.status === "active" && p.roles.includes("platform_owner"));
  const boot = s.audit.find((e) => e.row === 51);
  return [
    {
      label: "At least one active Platform Owner",
      state: owners.length > 0 ? "ok" : "open",
      detail: `${owners.length} active owner grant${owners.length === 1 ? "" : "s"} (invariant checked under a lock by 3C)`,
    },
    {
      label: "Bootstrap ceremony recorded",
      state: boot ? "ok" : "open",
      detail: boot ? `Redeemed ${formatDate(boot.at)} · ${boot.id}` : "No record",
      href: boot ? `/audit/${boot.id}` : undefined,
    },
    {
      label: "Recovery trust-anchor custody",
      state: "open",
      detail: "Owner decision OD-18; never recorded in the console or the repository",
    },
    {
      label: "Recovery waiting period",
      state: "open",
      detail: "Owner decision OD-18; no built-in value",
      href: "/configuration/admin.recovery.waitingPeriod",
    },
    {
      label: "Redundant owner authenticators",
      state: "open",
      detail: "Owner decision OD-18 (with OD-17 authenticator policy)",
    },
    {
      label: "Recovery rehearsal",
      state: "unknown",
      detail: "Not run: governed recovery is a 3C capability",
    },
  ];
}

const ICON = { ok: CircleCheck, open: CircleAlert, unknown: CircleDashed };
const TEXT = { ok: "Ready", open: "Open decision", unknown: "Unknown" };
const COLOR = {
  ok: "var(--af-color-success)",
  open: "var(--af-color-warning)",
  unknown: "var(--af-color-text-subtle)",
};

export function ReadinessList({ checks }: { checks: Check[] }) {
  return (
    <ul className="row-list" aria-label="Recovery readiness checks">
      {checks.map((c) => {
        const Icon = ICON[c.state];
        return (
          <li key={c.label} className="row-link" style={{ alignItems: "flex-start" }}>
            <Icon
              size={16}
              aria-hidden="true"
              style={{ flex: "none", marginTop: 2, color: COLOR[c.state] }}
            />
            <span className="row-main">
              <span className="row-title block">{c.label}</span>
              <span className="row-sub block">
                {c.href ? <Link href={c.href}>{c.detail}</Link> : c.detail}
              </span>
            </span>
            <Badge tone={c.state === "ok" ? "success" : c.state === "open" ? "warning" : "neutral"}>
              {TEXT[c.state]}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}
