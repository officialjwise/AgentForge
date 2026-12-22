"use client";

import { Flag, Handshake, KeyRound, ShieldAlert, Siren, Wrench } from "lucide-react";
import Link from "next/link";
import { Alert, Button, EmptyState, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { toastOutcome } from "../../ui/Toaster";
import {
  ClassChip,
  Freshness,
  Kpi,
  KpiStrip,
  PageHeader,
  RowRef,
  ServiceNotice,
  StateBadge,
  SyntheticTag,
  UnavailableReason,
} from "../../ui/kit";
import { orgName, staffName } from "../common";
import { displayValue } from "../config/ConfigList";

type SecEvent = PreviewState["securityEvents"][number];
type Tool = PreviewState["tools"][number];

export function SecurityScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  if (!s) return null;
  const me = actorOf(s);
  const ack = decideInitiate(me, 38);
  const pin = decideInitiate(me, 37);
  const openEvents = s.securityEvents.filter((e) => e.state === "open");
  const triage = s.abuse.filter((a) => a.state === "triage");
  const drifted = s.tools.filter((t) => t.state !== "approved");
  const liveGrants = s.consents.filter((c) => c.state === "granted");
  const breakGlassOpen = s.breakGlass.filter(
    (b) => b.state === "awaiting_approval" || b.state === "blocked_no_maximum",
  );
  const policies = s.config.filter((c) => c.key.startsWith("security."));
  const pendingPin = (t: Tool) =>
    s.approvals.find(
      (a) =>
        a.kind === "tool_pin" &&
        a.ref?.toolId === t.id &&
        (a.state === "proposed" || a.state === "cooling_off"),
    );

  const acknowledge = (e: SecEvent) =>
    ack.ok
      ? toastOutcome(actions.acknowledgeSecurityEvent(e.id))
      : toastOutcome(actions.attempt(`Acknowledge ${e.id}`, 38, e.id), "Refused");
  const proposePin = (t: Tool) =>
    dlg.open({
      title: `${t.state === "drifted" ? "Re-approve" : "Approve a pin for"} ${t.name}`,
      cls: "B",
      row: 37,
      summary: (
        <p>
          The pin binds {t.name} to {t.server} {t.version} at {t.digest}. Another eligible approver
          decides.
        </p>
      ),
      change: [
        {
          field: "Pin",
          before: t.state === "drifted" ? "previous digest" : "none",
          after: t.digest,
        },
      ],
      confirmLabel: "Propose pin",
      run: (reason) =>
        actions.propose({
          kind: "tool_pin",
          row: 37,
          title: `Pin ${t.name} at ${t.digest}`,
          summary: "Tool registry pin (5A-F05, 5A-F11).",
          reason,
          target: { kind: "tool", id: t.id, label: t.name },
          change: [{ field: "Pin", before: t.state, after: t.digest }],
          ref: { toolId: t.id },
        }),
    });

  const eventColumns: GridColumn<SecEvent>[] = [
    {
      id: "event",
      header: "Event",
      minWidth: "16rem",
      sort: (e) => e.summary,
      cell: (e) => (
        <span className="block">
          <Link href={`/security/events/${e.id}`} className="font-medium">
            {e.summary}
          </Link>
          <span className="block subtle mono" style={{ fontSize: "var(--af-text-xs)" }}>
            {e.id}
          </span>
        </span>
      ),
    },
    {
      id: "rule",
      header: "Rule",
      sort: (e) => e.rule,
      nowrap: true,
      cell: (e) => (
        <span className="mono" style={{ fontSize: "var(--af-text-xs)" }}>
          {e.rule}
        </span>
      ),
    },
    {
      id: "scope",
      header: "Scope",
      sort: (e) => orgName(s, e.org),
      cell: (e) => (
        <span className="truncate-cell" title={orgName(s, e.org)}>
          {orgName(s, e.org)}
        </span>
      ),
    },
    {
      id: "at",
      header: "Detected",
      sort: (e) => e.at,
      nowrap: true,
      cell: (e) => <span className="tabular">{formatUtc(e.at)}</span>,
    },
    {
      id: "severity",
      header: "Severity",
      sort: (e) => ({ high: 0, medium: 1, low: 2 })[e.severity as "high" | "medium" | "low"] ?? 3,
      cell: (e) => <StateBadge state={e.severity} />,
    },
    {
      id: "state",
      header: "State",
      sort: (e) => e.state,
      cell: (e) => <StateBadge state={e.state} />,
    },
  ];

  const toolColumns: GridColumn<Tool>[] = [
    {
      id: "name",
      header: "Tool",
      sort: (t) => t.name,
      nowrap: true,
      cell: (t) => <span className="mono">{t.name}</span>,
    },
    {
      id: "server",
      header: "Server and version",
      sort: (t) => t.server,
      cell: (t) => (
        <span>
          {t.server} <span className="subtle">{t.version}</span>
        </span>
      ),
    },
    {
      id: "digest",
      header: "Pinned digest",
      cell: (t) => <CopyValue value={t.digest} label="digest" />,
    },
    {
      id: "state",
      header: "Pin",
      sort: (t) => t.state,
      cell: (t) => <StateBadge state={t.state === "not_approved" ? "not approved" : t.state} />,
    },
    {
      id: "approval",
      header: "Approval",
      nowrap: true,
      cell: (t) => {
        const p = pendingPin(t);
        return p ? (
          <Link href={`/approvals/${p.id}`} className="mono">
            {p.id}
          </Link>
        ) : (
          <span className="subtle">—</span>
        );
      },
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        panelId="security"
        title="Security"
        lede="Security events, abuse cases, the tool registry and platform policy defaults. Tightening a default is protective (class A); broadening one needs an independent approver (class C)."
      />
      <ServiceNotice panelId="security" />

      <KpiStrip label="Security posture (synthetic)">
        <Kpi
          icon={ShieldAlert}
          label="Open events"
          value={openEvents.length}
          note={
            openEvents.some((e) => e.severity === "high") ? "includes high severity" : "none high"
          }
          tone={
            openEvents.some((e) => e.severity === "high")
              ? "danger"
              : openEvents.length
                ? "warning"
                : undefined
          }
        />
        <Kpi
          icon={Flag}
          label="Abuse in triage"
          value={triage.length}
          note="reviewed by an authorized role"
          tone={triage.length ? "warning" : undefined}
        />
        <Kpi
          icon={Wrench}
          label="Tools without a pin"
          value={drifted.length}
          note="drifted or never approved"
          tone={drifted.length ? "warning" : undefined}
        />
        <Kpi
          icon={Handshake}
          label="Delegated grants"
          value={liveGrants.length}
          note="live, consent-based"
          href="/access"
        />
        <Kpi
          icon={Siren}
          label="Break-glass requests"
          value={breakGlassOpen.length}
          note="none can be issued (OD-19)"
          href="/access"
        />
      </KpiStrip>

      <Panel aria-labelledby="ev-t" className="panel-flush">
        <PanelHeader
          id="ev-t"
          title="Security events"
          description="Operational metadata only: rule, scope and summary. No tenant content."
          actions={<SyntheticTag />}
        />
        {!ack.ok ? (
          <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}>
            <UnavailableReason id="ack-why">
              {ack.message} Choosing it records the refused attempt.
            </UnavailableReason>
          </div>
        ) : null}
        <DataGrid
          caption="Security events"
          rows={s.securityEvents}
          columns={eventColumns}
          rowKey={(e) => e.id}
          searchText={(e) => `${e.id} ${e.summary} ${e.rule} ${orgName(s, e.org)}`}
          searchPlaceholder="Search events, rules or scope"
          filters={[
            {
              id: "severity",
              label: "Severity",
              options: ["high", "medium", "low"].map((v) => ({ value: v, label: v })),
              test: (e, v) => e.severity === v,
            },
            {
              id: "state",
              label: "State",
              options: Array.from(new Set(s.securityEvents.map((e) => e.state))).map((v) => ({
                value: v,
                label: v,
              })),
              test: (e, v) => e.state === v,
            },
          ]}
          initialSort={{ id: "at", dir: "desc" }}
          rowActions={(e) => [
            { label: "Open", href: `/security/events/${e.id}` },
            ...(e.state === "open"
              ? [
                  {
                    label: ack.ok ? "Acknowledge" : "Acknowledge (not permitted)",
                    onSelect: () => acknowledge(e),
                  },
                ]
              : []),
          ]}
          rowTone={(e) =>
            e.state === "open" && e.severity === "high"
              ? "danger"
              : e.state === "open"
                ? "warning"
                : undefined
          }
          stateLabel="security events"
          empty={{ title: "No security events", body: "No rule has fired in this window." }}
        />
        <div style={{ padding: "var(--af-space-2) var(--af-panel-padding)" }}>
          <Freshness />
        </div>
      </Panel>

      <Panel aria-labelledby="tools-t" className="panel-flush">
        <PanelHeader
          id="tools-t"
          title="Tool registry"
          description="A pin binds a tool to a server, version and digest. A drifted tool is refused until re-approved (row 37, class B)."
        />
        {!pin.ok ? (
          <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}>
            <UnavailableReason id="pin-why">{pin.message}</UnavailableReason>
          </div>
        ) : null}
        <DataGrid
          caption="Tool registry"
          rows={s.tools}
          columns={toolColumns}
          rowKey={(t) => t.id}
          searchText={(t) => `${t.name} ${t.server} ${t.version}`}
          searchPlaceholder="Search tools"
          filters={[
            {
              id: "state",
              label: "Pin",
              options: Array.from(new Set(s.tools.map((t) => t.state))).map((v) => ({
                value: v,
                label: v.replace(/_/g, " "),
              })),
              test: (t, v) => t.state === v,
            },
          ]}
          rowActions={(t) => {
            const p = pendingPin(t);
            if (t.state === "approved") return [];
            if (p) return [{ label: "Open the pending approval", href: `/approvals/${p.id}` }];
            return [
              {
                label: pin.ok ? "Propose pin" : "Propose pin (not permitted)",
                onSelect: () =>
                  pin.ok
                    ? proposePin(t)
                    : toastOutcome(
                        actions.attempt(`Propose pin for ${t.name}`, 37, t.name),
                        "Refused",
                      ),
              },
            ];
          }}
          rowTone={(t) =>
            t.state === "drifted" ? "danger" : t.state !== "approved" ? "warning" : undefined
          }
          stateLabel="the tool registry"
          empty={{
            title: "No tools registered",
            body: "No MCP tool is pinned. Tools are refused until pinned.",
          }}
        />
      </Panel>

      <div className="split" data-even="true">
        <Panel aria-labelledby="abuse-t">
          <PanelHeader
            id="abuse-t"
            title="Abuse cases"
            description="Opened after review by an authorized role, never from a single heuristic such as sustained CPU. Containment is reversible."
          />
          {s.abuse.length === 0 ? (
            <EmptyState title="No abuse cases" headingLevel={3}>
              Nothing is under review.
            </EmptyState>
          ) : (
            <ul className="row-list" aria-label="Abuse cases">
              {s.abuse.map((a) => (
                <li key={a.id} className="row-link" style={{ cursor: "default" }}>
                  <span
                    className="prio"
                    data-tone={a.state === "triage" ? "warning" : "neutral"}
                    aria-hidden="true"
                  />
                  <span className="row-main">
                    <span className="row-title block">
                      <span className="mono">{a.id}</span> · {orgName(s, a.org)}
                    </span>
                    <span className="row-sub block">
                      Opened {formatUtc(a.opened)} · {a.containment} · reviewer{" "}
                      {a.reviewer ? staffName(s, a.reviewer) : "unassigned"}
                    </span>
                  </span>
                  <StateBadge state={a.state} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <div className="stack">
          <Panel aria-labelledby="pol-t">
            <PanelHeader
              id="pol-t"
              title="Platform policy defaults"
              description="Changes go through the configuration registry as versioned, governed proposals."
              actions={<Link href="/configuration">Configuration</Link>}
            />
            <ul className="row-list" aria-label="Policy defaults">
              {policies.map((c) => (
                <li key={c.key}>
                  <Link href={`/configuration/${encodeURIComponent(c.key)}`} className="row-link">
                    <span className="row-main">
                      <span className="row-title block mono">{c.key}</span>
                      <span className="row-sub block">
                        Effective: {displayValue(c)}
                        {c.lock ? " · locked" : ""}
                      </span>
                    </span>
                    {c.tightenRow ? <ClassChip cls="A" /> : null}
                    {c.broadenRow ? <ClassChip cls="C" /> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel aria-labelledby="keys-t">
            <PanelHeader
              id="keys-t"
              title="Signing keys"
              description="Matrix row 42: no role may read a signing key. Rotation is a Security Administrator ceremony outside this console."
            />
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
                <Button
                  size="sm"
                  onClick={() =>
                    toastOutcome(
                      actions.attempt("Read signing key material", 42, "release signing key"),
                      "Refused",
                    )
                  }
                >
                  <KeyRound size={14} aria-hidden="true" /> Read key material
                </Button>
                <p
                  className="subtle"
                  style={{ fontSize: "var(--af-text-xs)", marginTop: "0.375rem" }}
                >
                  Offered only to show the refusal: reading a signing key is prohibited for every
                  role. <RowRef row={42} />
                </p>
              </div>
              <Alert tone="info" title="Privileged access">
                Delegated-access grants and break-glass requests are on the{" "}
                <Link href="/access">Delegated access</Link> page.
              </Alert>
            </PanelBody>
          </Panel>
        </div>
      </div>
      {dlg.element}
    </div>
  );
}
