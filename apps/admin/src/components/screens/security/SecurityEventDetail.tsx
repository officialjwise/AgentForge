"use client";

import { ArrowLeft, Building2, Clock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { EmptyState, Panel, PanelBody } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState } from "@/preview/runtime";
import { CopyValue } from "../../ui/CopyValue";
import { GuardedButton } from "../../ui/Guarded";
import { TabPanel, Tabs } from "../../ui/Tabs";
import { toastOutcome } from "../../ui/Toaster";
import { ClassChip, PageHeader, RowRef, ServiceNotice, StateBadge } from "../../ui/kit";
import { RecentAudit, orgName, staffName } from "../common";

type TabId = "overview" | "timeline" | "related";

export function SecurityEventDetail({ id }: { id: string }) {
  const s = usePreviewState();
  const [tab, setTab] = useState<TabId>("overview");
  if (!s) return null;
  const e = s.securityEvents.find((x) => x.id === id);
  if (!e) {
    return (
      <div className="stack">
        <Link href="/security" className="inline-link" style={{ fontSize: "var(--af-text-xs)" }}>
          <ArrowLeft size={14} aria-hidden="true" /> Security
        </Link>
        <EmptyState
          icon={<ShieldAlert size={20} />}
          title="Security event not found"
          headingLevel={1}
        >
          No event has the identifier <span className="mono">{id}</span> in this snapshot.
        </EmptyState>
      </div>
    );
  }
  const me = actorOf(s);
  const ack = decideInitiate(me, 38);
  const abuse = s.abuse.find((a) => a.org === e.org && e.rule.startsWith("abuse."));
  const acks = s.audit
    .filter((a) => a.target === e.id && a.row === 38)
    .sort((a, b) => a.seq - b.seq);
  const timeline = [
    { at: e.at, who: "Rule engine (synthetic)", text: `Rule ${e.rule} fired.` },
    ...acks.map((a) => ({
      at: a.at,
      who: staffName(s, a.actorId),
      text:
        a.outcome === "denied"
          ? `Attempted acknowledgement, refused (${a.code}).`
          : "Acknowledged; triage started.",
    })),
    ...(e.state === "closed"
      ? [{ at: e.at, who: "Security Administrator (synthetic)", text: "Closed after review." }]
      : []),
  ];
  return (
    <div className="stack">
      <Link href="/security" className="inline-link" style={{ fontSize: "var(--af-text-xs)" }}>
        <ArrowLeft size={14} aria-hidden="true" /> Security
      </Link>
      <PageHeader
        panelId="security"
        title={e.summary}
        actions={
          e.state === "open" ? (
            <GuardedButton
              variant="primary"
              decision={ack}
              attempt={() => actions.attempt(`Acknowledge ${e.id}`, 38, e.id)}
              onAllowed={() =>
                toastOutcome(actions.acknowledgeSecurityEvent(e.id), "Acknowledged (simulated)")
              }
            >
              Acknowledge
            </GuardedButton>
          ) : null
        }
      />
      <div className="entity-meta" style={{ marginTop: "-0.5rem" }}>
        <span>
          <CopyValue value={e.id} />
        </span>
        <span>
          <StateBadge state={e.severity} /> <StateBadge state={e.state} />
        </span>
        <span>
          <Building2 size={13} aria-hidden="true" />{" "}
          {e.org ? orgName(s, e.org) : "Platform (no tenant)"}
        </span>
        <span>
          <Clock size={13} aria-hidden="true" /> {formatUtc(e.at)}
        </span>
      </div>
      <ServiceNotice panelId="security" />
      <Panel aria-labelledby="se-tabs" className="panel-flush">
        <h2 id="se-tabs" className="af-sr-only">
          Security event
        </h2>
        <Tabs
          idBase="se"
          label="Event sections"
          tabs={[
            { id: "overview", label: "Overview" },
            { id: "timeline", label: "Timeline", count: timeline.length },
            { id: "related", label: "Audit records" },
          ]}
          value={tab}
          onChange={setTab}
        />
        <TabPanel idBase="se" id="overview" value={tab}>
          <PanelBody>
            <dl className="kv">
              <dt>Rule</dt>
              <dd className="mono">{e.rule}</dd>
              <dt>Scope</dt>
              <dd>{e.org ? orgName(s, e.org) : "Platform (staff realm)"}</dd>
              <dt>Summary</dt>
              <dd>{e.summary}</dd>
              <dt>Data captured</dt>
              <dd className="muted">
                Operational metadata only: rule, scope, counts and identifiers. No tenant content,
                payload or credential.
              </dd>
              <dt>Triage</dt>
              <dd>
                <span className="chip-list">
                  <ClassChip cls="routine" />
                  <RowRef row={38} />
                </span>
              </dd>
              {abuse ? (
                <>
                  <dt>Abuse case</dt>
                  <dd>
                    <span className="mono">{abuse.id}</span> · {abuse.containment} ·{" "}
                    <StateBadge state={abuse.state} />
                  </dd>
                </>
              ) : null}
            </dl>
          </PanelBody>
        </TabPanel>
        <TabPanel idBase="se" id="timeline" value={tab}>
          <ol className="timeline" style={{ paddingTop: "0.5rem" }}>
            {timeline.map((t, i) => (
              <li key={`${t.at}-${i}`}>
                <span className="node" aria-hidden="true" />
                <div>
                  <p className="font-medium">{t.text}</p>
                  <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                    {t.who} · <span className="mono">{formatUtc(t.at)}</span>
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </TabPanel>
        <TabPanel idBase="se" id="related" value={tab}>
          <RecentAudit
            s={s}
            title="Audit records for this event"
            limit={10}
            filter={(a) => a.target === e.id}
          />
        </TabPanel>
      </Panel>
    </div>
  );
}
