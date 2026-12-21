"use client";

import { ArrowUpRight, Play } from "lucide-react";
import Link from "next/link";
import { Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import type { Decision } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import { actions, usePreviewState } from "@/preview/runtime";
import { CopyValue } from "../../ui/CopyValue";
import { GuardedButton } from "../../ui/Guarded";
import { ClassChip, PageHeader, RowRef, ServiceNotice } from "../../ui/kit";
import { RecentAudit, staffName } from "../common";
import { displayValue } from "../config/ConfigList";
import { ReadinessList, readiness } from "./readiness";

const OUTSIDE: Decision = {
  ok: false,
  code: "protected_control",
  message:
    "Bootstrap and recovery are ceremonies outside the console (row 51, sections 7 and 8 of the record). No console session can start, approve, shorten or skip them.",
  row: 51,
};

const PROCEDURE = [
  {
    title: "Initiate from the external trust anchor",
    body: "The anchor is held outside the application and outside the cloud account it recovers. Its custody is an owner decision and is never recorded here.",
  },
  {
    title: "Waiting period with notification",
    body: "Every active owner and the out-of-band channel are notified at once. The duration is an owner decision (OD-18) with no built-in value.",
  },
  {
    title: "Cancellation window",
    body: "Any active owner can cancel during the wait. A cancelled recovery leaves the existing grants untouched.",
  },
  {
    title: "Completion",
    body: "A new owner grant is issued with phishing-resistant MFA; the lost authenticators are revoked. There is no master credential at any step.",
  },
  {
    title: "Retrospective review",
    body: "The recovery, its reason and every notice are reviewed and appended to the audit trail.",
  },
];

export function RecoveryScreen() {
  const s = usePreviewState();
  if (!s) return null;
  const checks = readiness(s);
  const open = checks.filter((c) => c.state !== "ok").length;
  const boot = s.audit.find((e) => e.row === 51);
  const owners = s.staff.filter((p) => p.roles.includes("platform_owner"));
  const decisions = s.config.filter((c) => c.openDecision && c.source === "unset");
  return (
    <div className="stack">
      <PageHeader
        panelId="recovery"
        title="Bootstrap and recovery"
        lede="The first owner is created once. Recovery runs outside the console, from a trust anchor held outside the application and its cloud account."
        actions={
          <GuardedButton
            decision={OUTSIDE}
            attempt={() =>
              actions.attempt(
                "Start governed recovery from the console",
                51,
                "platform owner recovery",
              )
            }
            onAllowed={() => undefined}
          >
            <Play size={14} aria-hidden="true" /> Start recovery
          </GuardedButton>
        }
      />
      <ServiceNotice panelId="recovery" />

      <div className="split">
        <div className="stack">
          <Panel aria-labelledby="rc-ready">
            <PanelHeader
              id="rc-ready"
              title="Activation readiness"
              description={
                open
                  ? `${open} of ${checks.length} items open: not ready for production activation.`
                  : "All items ready."
              }
            />
            <ReadinessList checks={checks} />
          </Panel>
          <Panel aria-labelledby="rc-proc">
            <PanelHeader
              id="rc-proc"
              title="Governed recovery"
              description="The procedure 3C implements. Not rehearsed: the capability does not exist yet."
              actions={
                <span className="chip-list">
                  <ClassChip cls="ceremony" />
                  <RowRef row={51} />
                </span>
              }
            />
            <ol className="procedure">
              {PROCEDURE.map((p, i) => (
                <li key={p.title}>
                  <span className="procedure-n" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span>
                    <span className="row-title block">{p.title}</span>
                    <span className="row-sub block">{p.body}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <div className="stack">
          <Panel aria-labelledby="rc-boot">
            <PanelHeader
              id="rc-boot"
              title="Bootstrap ceremony"
              description="One-time; the token cannot be redeemed twice."
            />
            <PanelBody>
              {boot ? (
                <dl className="kv kv-tight">
                  <dt>Record</dt>
                  <dd>
                    <Link href={`/audit/${boot.id}`} className="mono">
                      {boot.id}
                    </Link>
                  </dd>
                  <dt>Redeemed</dt>
                  <dd className="mono">{formatUtc(boot.at)}</dd>
                  <dt>Principal</dt>
                  <dd>{staffName(s, boot.actorId)}</dd>
                  <dt>Granted</dt>
                  <dd>{boot.target}</dd>
                  <dt>Correlation</dt>
                  <dd>
                    <CopyValue value={boot.correlationId} />
                  </dd>
                </dl>
              ) : (
                <p className="muted">No bootstrap record.</p>
              )}
              <p className="subtle" style={{ marginTop: "0.75rem", fontSize: "var(--af-text-xs)" }}>
                <Link href="/auth/bootstrap" className="inline-link">
                  Walk through the ceremony screen <ArrowUpRight size={13} aria-hidden="true" />
                </Link>
              </p>
            </PanelBody>
          </Panel>
          <Panel aria-labelledby="rc-own">
            <PanelHeader
              id="rc-own"
              title="Owner grants"
              description={`${owners.filter((p) => p.status === "active").length} active`}
            />
            <ul className="row-list">
              {owners.map((p) => (
                <li key={p.id} className="row-link">
                  <span className="row-main">
                    <span className="row-title block">{p.name}</span>
                    <span className="row-sub block mono">
                      {p.id} · origin {p.origin}
                    </span>
                  </span>
                  <span className="chip">{p.authenticator}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel aria-labelledby="rc-od">
            <PanelHeader
              id="rc-od"
              title="Open owner decisions"
              description="No value is built in; the console shows the gap rather than a default."
            />
            <ul className="row-list">
              {decisions.map((c) => (
                <li key={c.key}>
                  <Link href={`/configuration/${encodeURIComponent(c.key)}`} className="row-link">
                    <span className="row-main">
                      <span className="row-title block mono truncate">{c.key}</span>
                      <span className="row-sub block">{displayValue(c)}</span>
                    </span>
                    <span className="chip">{c.openDecision}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <RecentAudit s={s} title="Ceremony and recovery records" filter={(e) => e.row === 51} />
    </div>
  );
}
