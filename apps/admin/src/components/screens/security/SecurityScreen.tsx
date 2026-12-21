"use client";

import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Alert, Button, DataTable, EmptyState, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState, type Outcome } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { ClassChip, Figure, Freshness, OutcomeAlert, PageHeader, RowRef, ServiceNotice, StateBadge, StateGate, UnavailableReason } from "../../ui/kit";
import { orgName, staffName } from "../common";
import { displayValue } from "../config/ConfigList";

export function SecurityScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  if (!s) return null;
  const me = actorOf(s);
  const ack = decideInitiate(me, 38);
  const pin = decideInitiate(me, 37);
  const openEvents = s.securityEvents.filter((e) => e.state === "open");
  const triage = s.abuse.filter((a) => a.state === "triage");
  const drifted = s.tools.filter((t) => t.state !== "approved");
  const liveGrants = s.consents.filter((c) => c.state === "granted");
  const policies = s.config.filter((c) => c.key.startsWith("security."));
  return (
    <div className="stack">
      <PageHeader
        panelId="security"
        title="Security"
        lede="Security events, abuse cases, the tool registry and platform policy defaults. Tightening a default is protective (class A); broadening one needs an independent approver (class C)."
      />
      <ServiceNotice panelId="security" />

      <Panel aria-labelledby="sec-sum">
        <PanelHeader id="sec-sum" title="Posture" description="Counts over the synthetic snapshot." />
        <div className="figures">
          <Figure label="Open security events" value={openEvents.length} note="row 38" />
          <Figure label="Abuse cases in triage" value={triage.length} note="reviewed by an authorized role" />
          <Figure label="Tools needing a pin decision" value={drifted.length} note="drifted or never approved" />
          <Figure label="Live delegated-access grants" value={liveGrants.length} note="0 is a value, not missing" />
          <Figure label="Active break-glass grants" value={0} note="none issued in the preview" />
        </div>
        <PanelBody><Freshness /></PanelBody>
      </Panel>

      <Panel aria-labelledby="ev-t">
        <PanelHeader id="ev-t" title="Security events" description="Operational metadata only: rule, scope and summary. No tenant content." />
        {!ack.ok ? <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}><UnavailableReason id="ack-why">{ack.message}</UnavailableReason></div> : null}
        <StateGate label="security events" emptyTitle="No security events" emptyBody="No rule has fired in this window.">
          <DataTable caption="Security events">
            <thead>
              <tr>
                <th scope="col">Event</th>
                <th scope="col">Rule</th>
                <th scope="col">Scope</th>
                <th scope="col">Severity</th>
                <th scope="col">State</th>
                <th scope="col"><span className="af-sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {s.securityEvents.map((e) => (
                <tr key={e.id}>
                  <td style={{ minWidth: "16rem" }}>
                    <Link href={`/security/events/${e.id}`} className="font-medium">{e.summary}</Link>
                    <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}><span className="mono">{e.id}</span> · {formatUtc(e.at)}</span>
                  </td>
                  <td className="mono" style={{ whiteSpace: "nowrap" }}>{e.rule}</td>
                  <td>{orgName(s, e.org)}</td>
                  <td><StateBadge state={e.severity} /></td>
                  <td><StateBadge state={e.state} /></td>
                  <td>
                    {e.state === "open" ? (
                      <GuardedButton showReason={false} decision={ack} attempt={() => actions.attempt(`Acknowledge ${e.id}`, 38, e.id)} onAllowed={() => setOutcome(actions.acknowledgeSecurityEvent(e.id))}>
                        Acknowledge
                      </GuardedButton>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </StateGate>
        {outcome ? <div style={{ padding: "var(--af-space-3) var(--af-panel-padding)" }}><OutcomeAlert outcome={outcome} /></div> : null}
      </Panel>

      <div className="split" data-even="true">
        <Panel aria-labelledby="tools-t">
          <PanelHeader id="tools-t" title="Tool registry" description="Pins bind a tool to a server, version and digest. A drifted tool is refused until re-approved (row 37, class B)." />
          {!pin.ok ? <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}><UnavailableReason id="pin-why">{pin.message}</UnavailableReason></div> : null}
          <ul className="row-list" aria-label="Tools">
            {s.tools.map((t) => {
              const pending = s.approvals.find((a) => a.kind === "tool_pin" && a.ref?.toolId === t.id && (a.state === "proposed" || a.state === "cooling_off"));
              return (
                <li key={t.id} className="row-link" style={{ cursor: "default" }}>
                  <span className="row-main">
                    <span className="row-title block mono">{t.name}</span>
                    <span className="row-sub block">{t.server} · {t.version} · <span className="mono">{t.digest}</span></span>
                  </span>
                  <StateBadge state={t.state === "not_approved" ? "not approved" : t.state} />
                  {t.state === "approved" ? null : pending ? (
                    <Link href={`/approvals/${pending.id}`} className="mono">{pending.id}</Link>
                  ) : (
                    <GuardedButton
                      showReason={false}
                      decision={pin}
                      attempt={() => actions.attempt(`Propose pin for ${t.name}`, 37, t.name)}
                      onAllowed={() =>
                        dlg.open({
                          title: `${t.state === "drifted" ? "Re-approve" : "Approve a pin for"} ${t.name}`,
                          cls: "B",
                          row: 37,
                          summary: <p>The pin binds {t.name} to {t.server} {t.version} at {t.digest}. Another eligible approver decides.</p>,
                          change: [{ field: "Pin", before: t.state === "drifted" ? "previous digest" : "none", after: t.digest }],
                          confirmLabel: "Propose pin",
                          run: (reason) => actions.propose({ kind: "tool_pin", row: 37, title: `Pin ${t.name} at ${t.digest}`, summary: "Tool registry pin (5A-F05, 5A-F11).", reason, target: { kind: "tool", id: t.id, label: t.name }, change: [{ field: "Pin", before: t.state, after: t.digest }], ref: { toolId: t.id } }),
                        })
                      }
                    >
                      Propose pin
                    </GuardedButton>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel aria-labelledby="abuse-t">
          <PanelHeader id="abuse-t" title="Abuse cases" description="Opened after review by an authorized role, never from a single heuristic such as sustained CPU. Containment is reversible." />
          {s.abuse.length === 0 ? (
            <EmptyState title="No abuse cases" headingLevel={3}>Nothing is under review.</EmptyState>
          ) : (
            <ul className="row-list" aria-label="Abuse cases">
              {s.abuse.map((a) => (
                <li key={a.id} className="row-link" style={{ cursor: "default" }}>
                  <span className="prio" data-tone={a.state === "triage" ? "warning" : "neutral"} aria-hidden="true" />
                  <span className="row-main">
                    <span className="row-title block"><span className="mono">{a.id}</span> · {orgName(s, a.org)}</span>
                    <span className="row-sub block">Opened {formatUtc(a.opened)} · {a.containment} · reviewer {a.reviewer ? staffName(s, a.reviewer) : "unassigned"}</span>
                  </span>
                  <StateBadge state={a.state} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="split" data-even="true">
        <Panel aria-labelledby="pol-t">
          <PanelHeader id="pol-t" title="Platform policy defaults" description="Changes go through the configuration registry as versioned, governed proposals." actions={<Link href="/configuration">Configuration</Link>} />
          <ul className="row-list" aria-label="Policy defaults">
            {policies.map((c) => (
              <li key={c.key}>
                <Link href={`/configuration/${encodeURIComponent(c.key)}`} className="row-link">
                  <span className="row-main">
                    <span className="row-title block mono">{c.key}</span>
                    <span className="row-sub block">Effective: {displayValue(c)}{c.lock ? " · locked" : ""}</span>
                  </span>
                  {c.tightenRow ? <ClassChip cls="A" /> : null}
                  {c.broadenRow ? <ClassChip cls="C" /> : null}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel aria-labelledby="keys-t">
          <PanelHeader id="keys-t" title="Signing keys" description="Matrix row 42: no role may read a signing key. Rotation is a Security Administrator ceremony outside this console." />
          <PanelBody className="stack" style={{ gap: "0.75rem" }}>
            <dl className="kv">
              <dt>Release signing</dt>
              <dd>Not provisioned (Phase 12 and 14D)</dd>
              <dt>Audit anchoring</dt>
              <dd>Not provisioned (3C)</dd>
              <dt>Key material</dt>
              <dd>Never displayed, exported or held by the console</dd>
            </dl>
            <div>
              <Button size="sm" onClick={() => setOutcome(actions.attempt("Read signing key material", 42, "release signing key"))}>
                <KeyRound size={14} aria-hidden="true" /> Read key material
              </Button>
              <p className="subtle" style={{ fontSize: "var(--af-text-xs)", marginTop: "0.375rem" }}>
                Offered only to show the refusal: reading a signing key is prohibited for every role. <RowRef row={42} />
              </p>
            </div>
            <Alert tone="info" title="Privileged access">
              Delegated-access grants and break-glass requests are on the <Link href="/access">Delegated access</Link> page.
            </Alert>
          </PanelBody>
        </Panel>
      </div>
      {dlg.element}
    </div>
  );
}
