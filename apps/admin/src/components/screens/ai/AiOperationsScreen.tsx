"use client";

import { Check, KeyRound, PowerOff, RotateCcw, Rocket } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Alert, DataTable, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate, type Decision } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, MODEL_USAGE, usePreviewState, type Outcome } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { ClassChip, Figure, Freshness, OutcomeAlert, PageHeader, RowRef, ServiceNotice, StateBadge, StateGate, UnavailableReason } from "../../ui/kit";
import { staffName } from "../common";

const STAGES = [
  { id: "draft", label: "Draft" },
  { id: "staged", label: "Staged" },
  { id: "active", label: "Active" },
  { id: "rolled_back", label: "Rolled back" },
] as const;

function stageIndex(stage: string): number {
  if (stage === "draft" || stage === "awaiting_stage") return 0;
  if (stage === "staged" || stage === "awaiting_activation") return 1;
  if (stage === "active" || stage === "awaiting_rollback") return 2;
  return 3;
}

export function AiOperationsScreen() {
  const s = usePreviewState();
  const dlg = useActionDialog();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  if (!s) return null;
  const me = actorOf(s);
  const isAiOps = me.roles.includes("ai_ops_admin");
  const reviewDecision: Decision = isAiOps ? { ok: true, code: "allowed", message: "" } : { ok: false, code: "role_not_permitted", message: "Evaluation review is the AI Operations Administrator's." };
  const disable = decideInitiate(me, 12);
  const reenable = decideInitiate(me, 13);
  const rollout = decideInitiate(me, 11);
  const rotate = decideInitiate(me, 14);
  const active = s.routing.find((r) => r.state === "active");
  const candidate = s.routing.find((r) => r.state === "candidate" || r.state === "staged");
  const ro = s.rollouts[0];
  const ev = ro ? s.evaluations.find((e) => e.id === ro.evaluationId) : undefined;
  const pendingRollout = ro ? s.approvals.find((a) => a.ref?.rolloutId === ro.id && (a.state === "proposed" || a.state === "cooling_off")) : undefined;

  const step = (kind: "stage" | "activate" | "rollback", label: string) =>
    ro
      ? dlg.open({
          title: `${label}: ${ro.subject}`,
          cls: "B",
          row: 11,
          summary: <p>{kind === "rollback" ? `Restores ${ro.from}. ` : `Moves ${ro.to} one step forward. `}A different eligible approver (Security Administrator) decides. Versions are activated, never edited in place.</p>,
          change: [{ field: "Routing profile", before: kind === "rollback" ? ro.to : ro.from, after: kind === "rollback" ? ro.from : `${ro.to}${kind === "stage" ? " (staged)" : ""}` }],
          confirmLabel: `Propose ${kind}`,
          run: (reason) => actions.proposeRolloutStep(ro.id, kind, reason),
        })
      : undefined;

  return (
    <div className="stack">
      <PageHeader
        panelId="ai_operations"
        title="AI operations"
        lede="Models, routing versions, evaluations, staged rollouts and agent manifests. Activation goes through review and a second approver; an emergency disable is immediate."
      />
      <ServiceNotice panelId="ai_operations" />

      <Panel aria-labelledby="ai-sum">
        <PanelHeader id="ai-sum" title="Current state" />
        <div className="figures">
          <Figure label="Active routing version" value={active?.version ?? "none"} note={active?.digest} />
          <Figure label="Candidate" value={candidate?.version ?? "none"} note={candidate ? `evaluation ${candidate.reviewed}` : undefined} />
          <Figure label="Models enabled" value={`${s.models.filter((m) => m.state === "active").length} of ${s.models.length}`} />
          <Figure label="Rollouts in progress" value={s.rollouts.filter((r) => !["active", "rolled_back"].includes(r.stage)).length} />
        </div>
      </Panel>

      {ro ? (
        <Panel aria-labelledby="ro-t">
          <PanelHeader id="ro-t" title={`Rollout ${ro.id}: ${ro.subject} ${ro.from} → ${ro.to}`} description={`Evaluation ${ro.evaluationId}${ev?.reviewedBy ? ` reviewed by ${staffName(s, ev.reviewedBy)}` : " not reviewed yet"}. Matrix row 11, class B.`} actions={<StateBadge state={ro.stage} />} />
          <PanelBody className="stack" style={{ gap: "1rem" }}>
            <ol className="chip-list" aria-label="Rollout stages" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {STAGES.map((st, i) => {
                const cur = stageIndex(ro.stage);
                const state = i < cur ? "done" : i === cur ? "current" : "next";
                return (
                  <li key={st.id} aria-current={state === "current" ? "step" : undefined} className="class-chip" data-cls={state === "current" ? "B" : undefined} style={{ opacity: state === "next" ? 0.6 : 1 }}>
                    {state === "done" ? <Check size={12} aria-hidden="true" /> : null} {st.label}
                    <span className="af-sr-only"> ({state})</span>
                  </li>
                );
              })}
            </ol>
            {pendingRollout ? (
              <Alert tone="warning" title="Waiting for a second approver">
                <Link href={`/approvals/${pendingRollout.id}`}>{pendingRollout.id}: {pendingRollout.title}</Link>
              </Alert>
            ) : null}
            <div className="actions">
              {ro.stage === "draft" ? (
                <GuardedButton decision={rollout} attempt={() => actions.attempt(`Stage ${ro.subject} ${ro.to}`, 11, ro.id)} onAllowed={() => step("stage", "Stage")}>
                  <Rocket size={14} aria-hidden="true" /> Propose staging
                </GuardedButton>
              ) : null}
              {ro.stage === "staged" ? (
                <GuardedButton decision={rollout} attempt={() => actions.attempt(`Activate ${ro.subject} ${ro.to}`, 11, ro.id)} onAllowed={() => step("activate", "Activate")}>
                  <Rocket size={14} aria-hidden="true" /> Propose activation
                </GuardedButton>
              ) : null}
              {ro.stage === "active" ? (
                <GuardedButton decision={rollout} attempt={() => actions.attempt(`Roll back ${ro.subject}`, 11, ro.id)} onAllowed={() => step("rollback", "Roll back")}>
                  <RotateCcw size={14} aria-hidden="true" /> Propose rollback
                </GuardedButton>
              ) : null}
            </div>
            {ro.stage === "draft" && !ev?.reviewedBy ? <UnavailableReason id="ro-why">Staging needs evaluation {ro.evaluationId} to be reviewed first. Proposing now is refused with a typed reason.</UnavailableReason> : null}
            <ol className="timeline" aria-label="Rollout history" style={{ padding: 0 }}>
              {[...ro.history].reverse().map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <span className="node" data-kind="action" aria-hidden="true" />
                  <div>
                    <p>{h.text}</p>
                    <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>{formatUtc(h.at)} · {staffName(s, h.actorId)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </PanelBody>
        </Panel>
      ) : null}

      <div className="split" data-even="true">
        <Panel aria-labelledby="ev-t">
          <PanelHeader id="ev-t" title="Evaluations" description="Results from synthetic repositories. Policy adherence and test outcomes, not model self-assessment." />
          <DataTable caption="Evaluations">
            <thead>
              <tr>
                <th scope="col">Evaluation</th>
                <th scope="col">Passed</th>
                <th scope="col">Failed</th>
                <th scope="col">Policy violations</th>
                <th scope="col">Review</th>
              </tr>
            </thead>
            <tbody>
              {s.evaluations.map((e) => (
                <tr key={e.id}>
                  <td><span className="mono">{e.id}</span><span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>{e.subject} · {e.suite}</span></td>
                  <td className="tabular">{e.passed}</td>
                  <td className="tabular">{e.failed}</td>
                  <td className="tabular">{e.policyViolations}</td>
                  <td>
                    {e.reviewedBy ? (
                      <span className="subtle">{staffName(s, e.reviewedBy)}</span>
                    ) : (
                      <GuardedButton showReason={false} decision={reviewDecision} attempt={() => actions.reviewEvaluation(e.id)} onAllowed={() => setOutcome(actions.reviewEvaluation(e.id))}>
                        Mark reviewed
                      </GuardedButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          {outcome ? <div style={{ padding: "var(--af-space-3) var(--af-panel-padding)" }}><OutcomeAlert outcome={outcome} /></div> : null}
        </Panel>

        <Panel aria-labelledby="use-t">
          <PanelHeader id="use-t" title="Model usage, last 24 h" description="Synthetic. Real usage comes from the model gateway (6A) with its own freshness." />
          <StateGate label="model usage" emptyTitle="No usage in this window" emptyBody="No run called a model in the last 24 hours.">
            <DataTable caption="Model usage">
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Runs</th>
                  <th scope="col">Input (M tokens)</th>
                  <th scope="col">Output (M tokens)</th>
                  <th scope="col">Errors</th>
                </tr>
              </thead>
              <tbody>
                {MODEL_USAGE.map((u) => (
                  <tr key={u.model}>
                    <td className="mono">{u.model}</td>
                    <td className="tabular">{u.runs}</td>
                    <td className="tabular">{u.inputMTokens.toFixed(1)}</td>
                    <td className="tabular">{u.outputMTokens.toFixed(1)}</td>
                    <td className="tabular">{u.errors}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            <PanelBody><Freshness window="24 h, UTC" /></PanelBody>
          </StateGate>
        </Panel>
      </div>

      <Panel aria-labelledby="models-t">
        <PanelHeader id="models-t" title="Model catalogue" description="Emergency disable is class A (row 12). Re-enabling a model disabled for cause is class B (row 13)." />
        {!disable.ok ? <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}><UnavailableReason id="dis-why">{disable.message}</UnavailableReason></div> : null}
        <DataTable caption="Models">
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Provider</th>
              <th scope="col">Data region</th>
              <th scope="col">State</th>
              <th scope="col"><span className="af-sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {s.models.map((m) => {
              const pending = s.approvals.find((a) => a.kind === "model_reenable" && a.ref?.modelId === m.id && (a.state === "proposed" || a.state === "cooling_off"));
              return (
                <tr key={m.id}>
                  <td className="mono">{m.model}</td>
                  <td>{m.provider}</td>
                  <td className="mono">{m.dataRegion}</td>
                  <td><StateBadge state={m.state} /></td>
                  <td>
                    {m.state === "active" ? (
                      <GuardedButton
                        showReason={false}
                        decision={disable}
                        attempt={() => actions.attempt(`Disable ${m.model}`, 12, m.id)}
                        onAllowed={() => dlg.open({ title: `Disable ${m.model} now`, cls: "A", row: 12, destructive: true, summary: <p>New runs stop using this model immediately. Running steps finish or fail according to their own policy. Re-enabling needs a second approver.</p>, change: [{ field: "State", before: "active", after: "disabled" }], confirmLabel: "Disable model", run: (reason) => actions.disableModel(m.id, reason) })}
                      >
                        <PowerOff size={14} aria-hidden="true" /> Disable
                      </GuardedButton>
                    ) : pending ? (
                      <Link href={`/approvals/${pending.id}`} className="mono">{pending.id}</Link>
                    ) : (
                      <GuardedButton
                        showReason={false}
                        decision={reenable}
                        attempt={() => actions.attempt(`Re-enable ${m.model}`, 13, m.id)}
                        onAllowed={() => dlg.open({ title: `Propose re-enabling ${m.model}`, cls: "B", row: 13, summary: <p>The model was disabled for cause. A Security Administrator approves its return.</p>, change: [{ field: "State", before: "disabled", after: "active" }], confirmLabel: "Propose re-enable", run: (reason) => actions.propose({ kind: "model_reenable", row: 13, title: `Re-enable ${m.model}`, summary: "Re-enable after a disable for cause.", reason, target: { kind: "model", id: m.id, label: m.model }, change: [{ field: "State", before: "disabled", after: "active" }], ref: { modelId: m.id } }) })}
                      >
                        Propose re-enable
                      </GuardedButton>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </Panel>

      <div className="split" data-even="true">
        <Panel aria-labelledby="agents-t">
          <PanelHeader id="agents-t" title="Agent manifests" description="A manifest that keeps its permissions is class B (row 15). One that widens them needs an independent approver (row 16, class C)." />
          <ul className="row-list" aria-label="Agent manifests">
            {s.agents.map((a) => {
              const row = a.widens ? 16 : 15;
              const d = decideInitiate(me, row);
              const pending = s.approvals.find((x) => x.kind === "agent_manifest" && x.ref?.agentId === a.id && (x.state === "proposed" || x.state === "cooling_off" || x.state === "refused_no_independent_approver"));
              return (
                <li key={a.id} className="row-link" style={{ cursor: "default" }}>
                  <span className="row-main">
                    <span className="row-title block"><span className="mono">{a.id}</span> {a.version}</span>
                    <span className="row-sub block">{a.change}</span>
                  </span>
                  <ClassChip cls={a.widens ? "C" : "B"} />
                  <StateBadge state={a.state} />
                  {a.state === "active" ? null : pending ? (
                    <Link href={`/approvals/${pending.id}`} className="mono">{pending.id}</Link>
                  ) : (
                    <GuardedButton
                      showReason={false}
                      decision={d}
                      attempt={() => actions.attempt(`Activate ${a.id} ${a.version}`, row, a.id)}
                      onAllowed={() => dlg.open({ title: `Propose activating ${a.id} ${a.version}`, cls: a.widens ? "C" : "B", row, summary: <p>{a.widens ? "This manifest widens permissions, so a genuinely independent approver must decide. With no such approver available the request is refused, never self-approved." : "Permissions are unchanged; a Security Administrator approves."}</p>, change: [{ field: "Manifest", before: "current", after: `${a.id} ${a.version}` }], confirmLabel: "Propose activation", run: (reason) => actions.propose({ kind: "agent_manifest", row, title: `Activate ${a.id} ${a.version}`, summary: a.change, reason, target: { kind: "agent", id: a.id, label: `${a.id} ${a.version}` }, ref: { agentId: a.id } }) })}
                    >
                      Propose activation
                    </GuardedButton>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel aria-labelledby="cred-t">
          <PanelHeader id="cred-t" title="Provider credentials" description="Write or rotate only (row 14). The console never shows or accepts a secret value." />
          <PanelBody className="stack" style={{ gap: "0.75rem" }}>
            <dl className="kv">
              <dt>Reference</dt>
              <dd><Link href="/configuration/ai.provider.alpha.credential" className="mono">ai.provider.alpha.credential</Link></dd>
              <dt>Value</dt>
              <dd>Never displayed</dd>
              <dt>Last rotation</dt>
              <dd>{s.config.find((c) => c.key === "ai.provider.alpha.credential")?.revisions.at(-1)?.at.slice(0, 10) ?? "unknown"}</dd>
            </dl>
            <div>
              <GuardedButton
                decision={rotate}
                attempt={() => actions.attempt("Rotate provider credential", 14, "ai.provider.alpha.credential")}
                onAllowed={() => dlg.open({ title: "Rotate the Provider Alpha credential", cls: "A", row: 14, summary: <p>The secret broker issues a new version and retires the old one. Nothing is typed or shown here; there is no field for a secret.</p>, change: [{ field: "Secret version", before: "current", after: "next" }], confirmLabel: "Rotate", run: (reason) => actions.rotateProviderCredential("ai.provider.alpha.credential", reason) })}
              >
                <KeyRound size={14} aria-hidden="true" /> Rotate credential
              </GuardedButton>
            </div>
            <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}><RowRef row={14} /> · held by the Security and AI Operations Administrators</p>
          </PanelBody>
        </Panel>
      </div>
      {dlg.element}
    </div>
  );
}
