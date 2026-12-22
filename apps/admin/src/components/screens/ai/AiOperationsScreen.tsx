"use client";

import {
  Check,
  ClipboardCheck,
  Cpu,
  FlaskConical,
  KeyRound,
  RotateCcw,
  Rocket,
  Route,
} from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { Alert, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate, type Decision } from "@/domain/decide";
import { formatUtc } from "@/lib/format";
import {
  actions,
  actorOf,
  MODEL_USAGE,
  usePreviewState,
  type PreviewState,
} from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { BarList } from "../../ui/charts";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { GuardedButton } from "../../ui/Guarded";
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
  StateGate,
  SyntheticTag,
  UnavailableReason,
} from "../../ui/kit";
import { staffName } from "../common";

type Evaluation = PreviewState["evaluations"][number];
type Model = PreviewState["models"][number];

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
  if (!s) return null;
  const me = actorOf(s);
  const isAiOps = me.roles.includes("ai_ops_admin");
  const reviewDecision: Decision = isAiOps
    ? { ok: true, code: "allowed", message: "" }
    : {
        ok: false,
        code: "role_not_permitted",
        message: "Evaluation review is the AI Operations Administrator's.",
      };
  const disable = decideInitiate(me, 12);
  const reenable = decideInitiate(me, 13);
  const rollout = decideInitiate(me, 11);
  const rotate = decideInitiate(me, 14);
  const active = s.routing.find((r) => r.state === "active");
  const candidate = s.routing.find((r) => r.state === "candidate" || r.state === "staged");
  const ro = s.rollouts[0];
  const ev = ro ? s.evaluations.find((e) => e.id === ro.evaluationId) : undefined;
  const pendingRollout = ro
    ? s.approvals.find(
        (a) => a.ref?.rolloutId === ro.id && (a.state === "proposed" || a.state === "cooling_off"),
      )
    : undefined;

  const unreviewed = s.evaluations.filter((e) => !e.reviewedBy).length;
  const pendingReenable = (m: Model) =>
    s.approvals.find(
      (a) =>
        a.kind === "model_reenable" &&
        a.ref?.modelId === m.id &&
        (a.state === "proposed" || a.state === "cooling_off"),
    );
  const openDisable = (m: Model) =>
    dlg.open({
      title: `Disable ${m.model} now`,
      cls: "A",
      row: 12,
      destructive: true,
      summary: (
        <p>
          New runs stop using this model immediately. Running steps finish or fail according to
          their own policy. Re-enabling needs a second approver.
        </p>
      ),
      change: [{ field: "State", before: "active", after: "disabled" }],
      confirmLabel: "Disable model",
      run: (reason) => actions.disableModel(m.id, reason),
    });
  const openReenable = (m: Model) =>
    dlg.open({
      title: `Propose re-enabling ${m.model}`,
      cls: "B",
      row: 13,
      summary: (
        <p>The model was disabled for cause. A Security Administrator approves its return.</p>
      ),
      change: [{ field: "State", before: "disabled", after: "active" }],
      confirmLabel: "Propose re-enable",
      run: (reason) =>
        actions.propose({
          kind: "model_reenable",
          row: 13,
          title: `Re-enable ${m.model}`,
          summary: "Re-enable after a disable for cause.",
          reason,
          target: { kind: "model", id: m.id, label: m.model },
          change: [{ field: "State", before: "disabled", after: "active" }],
          ref: { modelId: m.id },
        }),
    });

  const evalColumns: GridColumn<Evaluation>[] = [
    {
      id: "id",
      header: "Evaluation",
      sort: (e) => e.id,
      cell: (e) => (
        <span className="block">
          <span className="mono">{e.id}</span>
          <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>
            {e.subject} · {e.suite}
          </span>
        </span>
      ),
    },
    {
      id: "passed",
      header: "Passed",
      sort: (e) => e.passed,
      align: "end",
      cell: (e) => <span className="tabular">{e.passed}</span>,
    },
    {
      id: "failed",
      header: "Failed",
      sort: (e) => e.failed,
      align: "end",
      cell: (e) => <span className="tabular">{e.failed}</span>,
    },
    {
      id: "policy",
      header: "Policy violations",
      sort: (e) => e.policyViolations,
      align: "end",
      cell: (e) => <span className="tabular">{e.policyViolations}</span>,
    },
    {
      id: "review",
      header: "Review",
      sort: (e) => (e.reviewedBy ? 1 : 0),
      cell: (e) =>
        e.reviewedBy ? (
          <span className="subtle">{staffName(s, e.reviewedBy)}</span>
        ) : (
          <StateBadge state="pending" />
        ),
    },
  ];
  const modelColumns: GridColumn<Model>[] = [
    {
      id: "model",
      header: "Model",
      sort: (m) => m.model,
      nowrap: true,
      cell: (m) => <span className="mono">{m.model}</span>,
    },
    { id: "provider", header: "Provider", sort: (m) => m.provider, cell: (m) => m.provider },
    {
      id: "region",
      header: "Data region",
      sort: (m) => m.dataRegion,
      nowrap: true,
      cell: (m) => (
        <span className="mono" style={{ fontSize: "var(--af-text-xs)" }}>
          {m.dataRegion}
        </span>
      ),
    },
    {
      id: "state",
      header: "State",
      sort: (m) => m.state,
      cell: (m) => <StateBadge state={m.state} />,
    },
    {
      id: "approval",
      header: "Approval",
      nowrap: true,
      cell: (m) => {
        const p = pendingReenable(m);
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

  const step = (kind: "stage" | "activate" | "rollback", label: string) =>
    ro
      ? dlg.open({
          title: `${label}: ${ro.subject}`,
          cls: "B",
          row: 11,
          summary: (
            <p>
              {kind === "rollback" ? `Restores ${ro.from}. ` : `Moves ${ro.to} one step forward. `}A
              different eligible approver (Security Administrator) decides. Versions are activated,
              never edited in place.
            </p>
          ),
          change: [
            {
              field: "Routing profile",
              before: kind === "rollback" ? ro.to : ro.from,
              after:
                kind === "rollback" ? ro.from : `${ro.to}${kind === "stage" ? " (staged)" : ""}`,
            },
          ],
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

      <KpiStrip label="AI operations summary (synthetic)">
        <Kpi
          icon={Route}
          label="Active routing"
          value={active?.version ?? "none"}
          note={active?.digest}
        />
        <Kpi
          icon={FlaskConical}
          label="Candidate"
          value={candidate?.version ?? "none"}
          note={candidate ? `evaluation ${candidate.reviewed}` : "nothing staged"}
        />
        <Kpi
          icon={Cpu}
          label="Models enabled"
          value={`${s.models.filter((m) => m.state === "active").length} / ${s.models.length}`}
          note={s.models.some((m) => m.state !== "active") ? "one or more disabled" : "all enabled"}
          tone={s.models.some((m) => m.state !== "active") ? "warning" : undefined}
        />
        <Kpi
          icon={Rocket}
          label="Rollouts in progress"
          value={s.rollouts.filter((r) => !["active", "rolled_back"].includes(r.stage)).length}
        />
        <Kpi
          icon={ClipboardCheck}
          label="Evaluations to review"
          value={unreviewed}
          tone={unreviewed ? "warning" : undefined}
        />
      </KpiStrip>

      {ro ? (
        <Panel aria-labelledby="ro-t">
          <PanelHeader
            id="ro-t"
            title={`Rollout ${ro.id}: ${ro.subject} ${ro.from} → ${ro.to}`}
            description={`Evaluation ${ro.evaluationId}${ev?.reviewedBy ? ` reviewed by ${staffName(s, ev.reviewedBy)}` : " not reviewed yet"}. Matrix row 11, class B.`}
            actions={<StateBadge state={ro.stage} />}
          />
          <PanelBody className="stack" style={{ gap: "1rem" }}>
            <ol
              className="chip-list"
              aria-label="Rollout stages"
              style={{ listStyle: "none", padding: 0, margin: 0 }}
            >
              {STAGES.map((st, i) => {
                const cur = stageIndex(ro.stage);
                const state = i < cur ? "done" : i === cur ? "current" : "next";
                return (
                  <li
                    key={st.id}
                    aria-current={state === "current" ? "step" : undefined}
                    className="class-chip"
                    data-cls={state === "current" ? "B" : undefined}
                    // Upcoming stages are marked by a dashed border, not by dimming: dimmed text
                    // fell below the AA contrast ratio.
                    style={state === "next" ? { borderStyle: "dashed" } : undefined}
                  >
                    {state === "done" ? <Check size={12} aria-hidden="true" /> : null} {st.label}
                    <span className="af-sr-only"> ({state})</span>
                  </li>
                );
              })}
            </ol>
            {pendingRollout ? (
              <Alert tone="warning" title="Waiting for a second approver">
                <Link href={`/approvals/${pendingRollout.id}`}>
                  {pendingRollout.id}: {pendingRollout.title}
                </Link>
              </Alert>
            ) : null}
            <div className="actions">
              {ro.stage === "draft" ? (
                <GuardedButton
                  decision={rollout}
                  attempt={() => actions.attempt(`Stage ${ro.subject} ${ro.to}`, 11, ro.id)}
                  onAllowed={() => step("stage", "Stage")}
                >
                  <Rocket size={14} aria-hidden="true" /> Propose staging
                </GuardedButton>
              ) : null}
              {ro.stage === "staged" ? (
                <GuardedButton
                  decision={rollout}
                  attempt={() => actions.attempt(`Activate ${ro.subject} ${ro.to}`, 11, ro.id)}
                  onAllowed={() => step("activate", "Activate")}
                >
                  <Rocket size={14} aria-hidden="true" /> Propose activation
                </GuardedButton>
              ) : null}
              {ro.stage === "active" ? (
                <GuardedButton
                  decision={rollout}
                  attempt={() => actions.attempt(`Roll back ${ro.subject}`, 11, ro.id)}
                  onAllowed={() => step("rollback", "Roll back")}
                >
                  <RotateCcw size={14} aria-hidden="true" /> Propose rollback
                </GuardedButton>
              ) : null}
            </div>
            {ro.stage === "draft" && !ev?.reviewedBy ? (
              <UnavailableReason id="ro-why">
                Staging needs evaluation {ro.evaluationId} to be reviewed first. Proposing now is
                refused with a typed reason.
              </UnavailableReason>
            ) : null}
            <ol className="timeline" aria-label="Rollout history" style={{ padding: 0 }}>
              {[...ro.history].reverse().map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <span className="node" data-kind="action" aria-hidden="true" />
                  <div>
                    <p>{h.text}</p>
                    <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                      {formatUtc(h.at)} · {staffName(s, h.actorId)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </PanelBody>
        </Panel>
      ) : null}

      <div className="split">
        <Panel aria-labelledby="ev-t" className="panel-flush">
          <PanelHeader
            id="ev-t"
            title="Evaluations"
            description="Results from synthetic repositories: policy adherence and test outcomes, not model self-assessment."
            actions={<SyntheticTag />}
          />
          {!isAiOps ? (
            <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}>
              <UnavailableReason id="rev-why">
                {reviewDecision.message} Choosing it records the refused attempt.
              </UnavailableReason>
            </div>
          ) : null}
          <DataGrid
            caption="Evaluations"
            rows={s.evaluations}
            columns={evalColumns}
            rowKey={(e) => e.id}
            searchText={(e) => `${e.id} ${e.subject} ${e.suite}`}
            searchPlaceholder="Search evaluations"
            filters={[
              {
                id: "review",
                label: "Review",
                options: [
                  { value: "pending", label: "not reviewed" },
                  { value: "done", label: "reviewed" },
                ],
                test: (e, v) => (v === "done" ? Boolean(e.reviewedBy) : !e.reviewedBy),
              },
            ]}
            rowActions={(e) =>
              e.reviewedBy
                ? []
                : [
                    {
                      label: isAiOps ? "Mark reviewed" : "Mark reviewed (not permitted)",
                      onSelect: () => toastOutcome(actions.reviewEvaluation(e.id)),
                    },
                  ]
            }
            rowTone={(e) =>
              e.policyViolations > 0 ? "danger" : !e.reviewedBy ? "warning" : undefined
            }
            stateLabel="evaluations"
            empty={{ title: "No evaluations", body: "No suite has run against a candidate." }}
          />
        </Panel>

        <Panel aria-labelledby="use-t">
          <PanelHeader
            id="use-t"
            title="Model usage, last 24 h"
            description="Real usage comes from the model gateway (6A) with its own freshness."
            actions={<SyntheticTag />}
          />
          <div className="chart-body">
            <StateGate
              label="model usage"
              emptyTitle="No usage in this window"
              emptyBody="No run called a model in the last 24 hours."
            >
              <BarList
                caption="Runs per model, last 24 h (synthetic)"
                items={MODEL_USAGE.map((u) => ({ label: u.model, value: u.runs, tone: "accent" }))}
                unit="runs"
              />
              <dl className="kv" style={{ marginTop: "var(--af-space-3)" }}>
                {MODEL_USAGE.map((u) => (
                  <Fragment key={u.model}>
                    <dt className="mono">{u.model}</dt>
                    <dd className="tabular">
                      {u.inputMTokens.toFixed(1)} M in · {u.outputMTokens.toFixed(1)} M out ·{" "}
                      {u.errors} error{u.errors === 1 ? "" : "s"}
                    </dd>
                  </Fragment>
                ))}
              </dl>
              <div style={{ marginTop: "var(--af-space-3)" }}>
                <Freshness window="24 h, UTC" />
              </div>
            </StateGate>
          </div>
        </Panel>
      </div>

      <Panel aria-labelledby="models-t" className="panel-flush">
        <PanelHeader
          id="models-t"
          title="Model catalogue"
          description="Emergency disable is class A (row 12). Re-enabling a model disabled for cause is class B (row 13)."
        />
        {!disable.ok ? (
          <div style={{ padding: "0 var(--af-panel-padding) var(--af-space-3)" }}>
            <UnavailableReason id="dis-why">
              {disable.message} Choosing it records the refused attempt.
            </UnavailableReason>
          </div>
        ) : null}
        <DataGrid
          caption="Models"
          rows={s.models}
          columns={modelColumns}
          rowKey={(m) => m.id}
          searchText={(m) => `${m.model} ${m.provider} ${m.dataRegion}`}
          searchPlaceholder="Search models"
          filters={[
            {
              id: "provider",
              label: "Provider",
              options: Array.from(new Set(s.models.map((m) => m.provider))).map((v) => ({
                value: v,
                label: v,
              })),
              test: (m, v) => m.provider === v,
            },
            {
              id: "state",
              label: "State",
              options: Array.from(new Set(s.models.map((m) => m.state))).map((v) => ({
                value: v,
                label: v,
              })),
              test: (m, v) => m.state === v,
            },
          ]}
          rowActions={(m) => {
            const pending = pendingReenable(m);
            if (m.state === "active")
              return [
                {
                  label: disable.ok ? "Disable now" : "Disable now (not permitted)",
                  danger: true,
                  onSelect: () =>
                    disable.ok
                      ? openDisable(m)
                      : toastOutcome(actions.attempt(`Disable ${m.model}`, 12, m.id), "Refused"),
                },
              ];
            if (pending)
              return [{ label: "Open the pending approval", href: `/approvals/${pending.id}` }];
            return [
              {
                label: reenable.ok ? "Propose re-enable" : "Propose re-enable (not permitted)",
                onSelect: () =>
                  reenable.ok
                    ? openReenable(m)
                    : toastOutcome(actions.attempt(`Re-enable ${m.model}`, 13, m.id), "Refused"),
              },
            ];
          }}
          rowTone={(m) => (m.state !== "active" ? "warning" : undefined)}
          stateLabel="the model catalogue"
          empty={{ title: "No models", body: "No model is registered in the catalogue." }}
        />
      </Panel>

      <div className="split" data-even="true">
        <Panel aria-labelledby="agents-t">
          <PanelHeader
            id="agents-t"
            title="Agent manifests"
            description="A manifest that keeps its permissions is class B (row 15). One that widens them needs an independent approver (row 16, class C)."
          />
          <ul className="row-list" aria-label="Agent manifests">
            {s.agents.map((a) => {
              const row = a.widens ? 16 : 15;
              const d = decideInitiate(me, row);
              const pending = s.approvals.find(
                (x) =>
                  x.kind === "agent_manifest" &&
                  x.ref?.agentId === a.id &&
                  (x.state === "proposed" ||
                    x.state === "cooling_off" ||
                    x.state === "refused_no_independent_approver"),
              );
              return (
                <li key={a.id} className="row-link" style={{ cursor: "default" }}>
                  <span className="row-main">
                    <span className="row-title block">
                      <span className="mono">{a.id}</span> {a.version}
                    </span>
                    <span className="row-sub block">{a.change}</span>
                  </span>
                  <ClassChip cls={a.widens ? "C" : "B"} />
                  <StateBadge state={a.state} />
                  {a.state === "active" ? null : pending ? (
                    <Link href={`/approvals/${pending.id}`} className="mono">
                      {pending.id}
                    </Link>
                  ) : (
                    <GuardedButton
                      showReason={false}
                      decision={d}
                      attempt={() => actions.attempt(`Activate ${a.id} ${a.version}`, row, a.id)}
                      onAllowed={() =>
                        dlg.open({
                          title: `Propose activating ${a.id} ${a.version}`,
                          cls: a.widens ? "C" : "B",
                          row,
                          summary: (
                            <p>
                              {a.widens
                                ? "This manifest widens permissions, so a genuinely independent approver must decide. With no such approver available the request is refused, never self-approved."
                                : "Permissions are unchanged; a Security Administrator approves."}
                            </p>
                          ),
                          change: [
                            { field: "Manifest", before: "current", after: `${a.id} ${a.version}` },
                          ],
                          confirmLabel: "Propose activation",
                          run: (reason) =>
                            actions.propose({
                              kind: "agent_manifest",
                              row,
                              title: `Activate ${a.id} ${a.version}`,
                              summary: a.change,
                              reason,
                              target: { kind: "agent", id: a.id, label: `${a.id} ${a.version}` },
                              ref: { agentId: a.id },
                            }),
                        })
                      }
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
          <PanelHeader
            id="cred-t"
            title="Provider credentials"
            description="Write or rotate only (row 14). The console never shows or accepts a secret value."
          />
          <PanelBody className="stack" style={{ gap: "0.75rem" }}>
            <dl className="kv">
              <dt>Reference</dt>
              <dd>
                <Link href="/configuration/ai.provider.alpha.credential" className="mono">
                  ai.provider.alpha.credential
                </Link>
              </dd>
              <dt>Value</dt>
              <dd>Never displayed</dd>
              <dt>Last rotation</dt>
              <dd>
                {s.config
                  .find((c) => c.key === "ai.provider.alpha.credential")
                  ?.revisions.at(-1)
                  ?.at.slice(0, 10) ?? "unknown"}
              </dd>
            </dl>
            <div>
              <GuardedButton
                decision={rotate}
                attempt={() =>
                  actions.attempt("Rotate provider credential", 14, "ai.provider.alpha.credential")
                }
                onAllowed={() =>
                  dlg.open({
                    title: "Rotate the Provider Alpha credential",
                    cls: "A",
                    row: 14,
                    summary: (
                      <p>
                        The secret broker issues a new version and retires the old one. Nothing is
                        typed or shown here; there is no field for a secret.
                      </p>
                    ),
                    change: [{ field: "Secret version", before: "current", after: "next" }],
                    confirmLabel: "Rotate",
                    run: (reason) =>
                      actions.rotateProviderCredential("ai.provider.alpha.credential", reason),
                  })
                }
              >
                <KeyRound size={14} aria-hidden="true" /> Rotate credential
              </GuardedButton>
            </div>
            <p className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
              <RowRef row={14} /> · held by the Security and AI Operations Administrators
            </p>
          </PanelBody>
        </Panel>
      </div>
      {dlg.element}
    </div>
  );
}
