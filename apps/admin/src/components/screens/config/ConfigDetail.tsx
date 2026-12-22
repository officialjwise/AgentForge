"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  DataTable,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  SelectField,
  TextField,
} from "@agentforge/ui/react";
import {
  activeRevision,
  direction,
  effectiveValue,
  governingRow,
  validateValue,
  type ConfigEntry,
} from "@/domain/config";
import { decideInitiate } from "@/domain/decide";
import { CLASS_LABEL, matrixRow } from "@/domain/matrix";
import { ROLES } from "@/domain/roles";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog, type ActionRequest } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { ClassChip, PageHeader, RowRef, StateBadge, UnavailableReason } from "../../ui/kit";
import { TabPanel, Tabs, type TabSpec } from "../../ui/Tabs";
import { RecentAudit, staffName } from "../common";
import { displayValue, sourceText } from "./ConfigList";

type DetailTab = "value" | "history" | "compare" | "audit";
const DETAIL_TABS: readonly DetailTab[] = ["value", "history", "compare", "audit"];

const EFFECT: Record<ConfigEntry["changeEffect"], string> = {
  immediate: "Applies immediately",
  next_run: "Applies to the next run",
  restart: "Applies after a restart",
  next_session: "Applies from the next session",
};

/**
 * The editor is keyed by the active revision so the form resets after a change; the confirmation
 * dialog lives in the parent, so an activation does not unmount it and its outcome stays visible.
 */
function Editor({
  s,
  e,
  dlg,
}: {
  s: PreviewState;
  e: ConfigEntry;
  dlg: { open: (request: ActionRequest) => void };
}) {
  const me = actorOf(s);
  const current = effectiveValue(e);
  const base = activeRevision(e)?.rev ?? null;
  const [value, setValue] = useState<string>(current ?? "");
  const [touched, setTouched] = useState(false);
  const dirty = value !== (current ?? "");

  useEffect(() => {
    if (!dirty) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (e.type === "secret") {
    return (
      <Alert tone="info" title="Secret: never readable">
        The value lives in the secret store. Staff with the rotate verb (matrix row 14) rotate it
        there; the console never shows, copies or accepts it.
      </Alert>
    );
  }
  if (e.type === "version_ref") {
    return (
      <Alert
        tone="info"
        title="Governed activation only"
        actions={<Link href="/ai-operations#rollouts">Go to AI operations rollouts</Link>}
      >
        This key points at a reviewed version. It changes only by staging, activating or rolling
        back a reviewed version (matrix row 11). There is no editor.
      </Alert>
    );
  }
  if (e.lock) {
    return (
      <Alert tone="warning" title="Locked">
        {e.lock}
      </Alert>
    );
  }

  const error = touched ? validateValue(e, value) : undefined;
  const row = governingRow(e, current, value);
  const dir = direction(e, current, value);
  const decision =
    row === null
      ? {
          ok: false,
          code: "not_in_matrix" as const,
          message: "No matrix row governs this key yet (OD-33). It stays read-only.",
        }
      : decideInitiate(me, row);
  const cls = row === null ? "—" : matrixRow(row).cls;

  const submit = () => {
    setTouched(true);
    if (validateValue(e, value) || row === null) return;
    dlg.open({
      title: `Change ${e.key}`,
      cls,
      row,
      summary: (
        <p>
          {dir === "tighten"
            ? "This tightens the setting: a protective change, effective at once with a reason. "
            : dir === "broaden"
              ? "This broadens the setting and needs approval before it takes effect. "
              : ""}
          {cls === "B" || cls === "C"
            ? "It becomes a proposed revision; an eligible different person must approve it before activation. "
            : "It becomes the active revision at once. "}
          {EFFECT[e.changeEffect]}.
        </p>
      ),
      change: [{ field: e.key, before: String(current), after: value }],
      confirmLabel: cls === "B" || cls === "C" ? "Confirm and propose" : "Confirm and activate",
      run: (reason) => {
        const out = actions.proposeConfigChange(e.key, value, reason, base);
        if (out.ok) setTouched(false);
        return out;
      },
    });
  };

  const control =
    e.type === "boolean" || e.type === "enum" ? (
      <SelectField
        label="New value"
        value={value}
        error={error}
        onChange={(ev) => setValue(ev.target.value)}
        hint={`Safe default: ${e.safeDefault ?? "none"}`}
      >
        {(e.type === "boolean" ? ["true", "false"] : (e.allowed ?? [])).map((v) => (
          <option key={v} value={v}>
            {v}
            {v === current ? " (current)" : ""}
          </option>
        ))}
      </SelectField>
    ) : (
      <TextField
        label="New value"
        mono
        inputMode="numeric"
        value={value}
        error={error}
        onChange={(ev) => setValue(ev.target.value)}
        hint={`${e.unit ? `Unit: ${e.unit}. ` : ""}${e.min !== undefined ? `Between ${e.min} and ${e.max}. ` : ""}Safe default: ${e.safeDefault ?? "none"}`}
      />
    );

  return (
    <div className="stack" style={{ gap: "1rem" }}>
      {control}
      {dirty && row !== null ? (
        <p className="muted" style={{ fontSize: "var(--af-text-xs)" }}>
          This change is governed by <span className="mono">row {row}</span> (
          {matrixRow(row).action}): {CLASS_LABEL[cls]}.
        </p>
      ) : null}
      <div className="actions">
        <GuardedButton
          variant="primary"
          size="md"
          decision={decision}
          attempt={() =>
            actions.proposeConfigChange(e.key, value || String(current), "attempt", base)
          }
          onAllowed={submit}
        >
          Review change
        </GuardedButton>
        <Button
          disabled={!dirty}
          onClick={() => {
            setValue(current ?? "");
            setTouched(false);
          }}
        >
          Discard
        </Button>
        {dirty ? <Badge tone="warning">Unsaved change</Badge> : null}
      </div>
    </div>
  );
}

function Compare({ e }: { e: ConfigEntry }) {
  const revs = [...e.revisions].sort((a, b) => b.rev - a.rev);
  const [a, setA] = useState(String(revs[1]?.rev ?? revs[0]?.rev ?? ""));
  const [b, setB] = useState(String(revs[0]?.rev ?? ""));
  if (revs.length < 2) return <p className="muted">Comparison needs at least two revisions.</p>;
  const ra = revs.find((r) => String(r.rev) === a);
  const rb = revs.find((r) => String(r.rev) === b);
  return (
    <div className="stack" style={{ gap: "0.75rem" }}>
      <div className="form-grid" data-cols="2">
        <SelectField label="From revision" value={a} onChange={(ev) => setA(ev.target.value)}>
          {revs.map((r) => (
            <option key={r.rev} value={r.rev}>
              Revision {r.rev} · {r.state}
            </option>
          ))}
        </SelectField>
        <SelectField label="To revision" value={b} onChange={(ev) => setB(ev.target.value)}>
          {revs.map((r) => (
            <option key={r.rev} value={r.rev}>
              Revision {r.rev} · {r.state}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="diff" aria-label={`Revision ${a} compared with revision ${b}`}>
        <div className="diff-before">
          <p className="diff-label">Revision {a}</p>
          <p className="mono break-anywhere">{String(ra?.value)}</p>
          <p className="subtle" style={{ fontSize: "var(--af-text-xs)", marginTop: 4 }}>
            {ra?.reason}
          </p>
        </div>
        <div className="diff-after">
          <p className="diff-label">Revision {b}</p>
          <p className="mono break-anywhere">{String(rb?.value)}</p>
          <p className="subtle" style={{ fontSize: "var(--af-text-xs)", marginTop: 4 }}>
            {rb?.reason}
          </p>
        </div>
      </div>
      {ra?.value === rb?.value ? <p className="muted">The values are identical.</p> : null}
    </div>
  );
}

function History({ s, e }: { s: PreviewState; e: ConfigEntry }) {
  const me = actorOf(s);
  const dlg = useActionDialog();
  const current = effectiveValue(e);
  const revs = [...e.revisions].sort((a, b) => b.rev - a.rev);
  if (!revs.length)
    return (
      <EmptyState title="No revisions" headingLevel={3}>
        The key has no recorded value; the built-in default or the open decision applies.
      </EmptyState>
    );
  return (
    <>
      <DataTable caption={`Revision history of ${e.key}`}>
        <thead>
          <tr>
            <th scope="col">Revision</th>
            <th scope="col">Value</th>
            <th scope="col">Changed by</th>
            <th scope="col">Reason</th>
            <th scope="col">State</th>
            <th scope="col">
              <span className="af-sr-only">Rollback</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {revs.map((r) => {
            const eligible =
              r.state === "superseded" &&
              String(r.value) !== String(current) &&
              !e.lock &&
              e.type !== "secret" &&
              e.type !== "version_ref";
            const row = governingRow(e, current, String(r.value));
            return (
              <tr key={r.rev}>
                <td className="tabular">
                  {r.rev}
                  {r.rollbackOf ? (
                    <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                      restores {r.rollbackOf}
                    </span>
                  ) : null}
                </td>
                <td className="mono" style={{ fontSize: "var(--af-text-xs)" }}>
                  {String(r.value)}
                </td>
                <td>
                  {staffName(s, r.actorId)}
                  <span className="block subtle tabular" style={{ fontSize: "var(--af-text-xs)" }}>
                    {formatUtc(r.at)}
                  </span>
                </td>
                <td style={{ minWidth: "12rem" }}>
                  {r.reason}
                  {r.approvalId ? (
                    <span className="block">
                      <Link
                        href={`/approvals/${r.approvalId}`}
                        className="mono"
                        style={{ fontSize: "var(--af-text-xs)" }}
                      >
                        {r.approvalId}
                      </Link>
                    </span>
                  ) : null}
                </td>
                <td>
                  <StateBadge state={r.state} />
                </td>
                <td style={{ minWidth: "9rem" }}>
                  {eligible && row !== null ? (
                    <GuardedButton
                      decision={decideInitiate(me, row)}
                      showReason={false}
                      attempt={() => actions.proposeConfigRollback(e.key, r.rev, "attempt")}
                      onAllowed={() =>
                        dlg.open({
                          title: `Roll back ${e.key} to revision ${r.rev}`,
                          cls: matrixRow(row).cls,
                          row,
                          summary: (
                            <p>
                              Creates a new revision with the value of revision {r.rev}. Earlier
                              revisions stay as they are.
                            </p>
                          ),
                          change: [
                            { field: e.key, before: String(current), after: String(r.value) },
                          ],
                          confirmLabel:
                            matrixRow(row).cls === "B" || matrixRow(row).cls === "C"
                              ? "Confirm and propose"
                              : "Confirm rollback",
                          run: (reason) => actions.proposeConfigRollback(e.key, r.rev, reason),
                        })
                      }
                    >
                      Roll back
                    </GuardedButton>
                  ) : (
                    <span className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                      {r.state === "active"
                        ? "Current"
                        : r.state === "superseded"
                          ? "Same as current"
                          : "Not eligible"}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      {dlg.element}
    </>
  );
}

export function ConfigDetail({ configKey }: { configKey: string }) {
  const s = usePreviewState();
  const dlg = useActionDialog();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = params.get("tab") as DetailTab | null;
  const tab: DetailTab = requested && DETAIL_TABS.includes(requested) ? requested : "value";
  const setTab = (next: DetailTab) =>
    router.replace(next === "value" ? pathname : `${pathname}?tab=${next}`, { scroll: false });
  if (!s) return null;
  const e = s.config.find((c) => c.key === configKey);
  if (!e) {
    return (
      <EmptyState
        title="Unknown configuration key"
        headingLevel={1}
        actions={<Link href="/configuration">All keys</Link>}
      >
        <span className="mono">{configKey}</span> is not in the registry. Unregistered keys cannot
        be read or written.
      </EmptyState>
    );
  }
  const pending = e.revisions.filter((r) => r.state === "proposed");
  const audits = s.audit.filter(
    (a) => a.target === e.key || a.target.startsWith(`${e.key} `),
  ).length;
  const tabs: TabSpec<DetailTab>[] = [
    { id: "value", label: "Value", count: pending.length || undefined },
    { id: "history", label: "History", count: e.revisions.length },
    { id: "compare", label: "Compare" },
    { id: "audit", label: "Audit", count: audits },
  ];
  const rows = Array.from(
    new Set([e.tightenRow, e.broadenRow, e.row].filter((r): r is number => typeof r === "number")),
  );
  return (
    <div className="stack">
      {dlg.element}
      <PageHeader
        panelId="configuration"
        title={<span className="mono break-anywhere">{e.key}</span>}
        lede={e.description}
        eyebrow={<Badge tone="neutral">{e.group}</Badge>}
      />
      <div className="split">
        <div className="stack">
          <Tabs idBase="cfgd" label="Key sections" tabs={tabs} value={tab} onChange={setTab} />
          <TabPanel idBase="cfgd" id="value" value={tab}>
            <Panel aria-labelledby="edit">
              <PanelHeader
                id="edit"
                title="Change value"
                description="Validated here, enforced by the server. Approval classes come from the permission matrix."
              />
              <PanelBody>
                {pending.length ? (
                  <div style={{ marginBottom: "1rem" }}>
                    <Alert
                      tone="warning"
                      title={`${pending.length} proposed revision${pending.length > 1 ? "s" : ""} awaiting approval`}
                    >
                      {pending.map((r) => {
                        const apr = s.approvals.find(
                          (a) => a.ref?.key === e.key && a.ref?.rev === String(r.rev),
                        );
                        return (
                          <span key={r.rev} className="block">
                            Revision {r.rev} → <span className="mono">{String(r.value)}</span>
                            {apr ? (
                              <>
                                {" "}
                                · <Link href={`/approvals/${apr.id}`}>{apr.id}</Link>
                              </>
                            ) : null}
                          </span>
                        );
                      })}
                    </Alert>
                  </div>
                ) : null}
                <Editor
                  key={`${e.key}-${activeRevision(e)?.rev ?? "none"}`}
                  s={s}
                  e={e}
                  dlg={dlg}
                />
              </PanelBody>
            </Panel>
          </TabPanel>
          <TabPanel idBase="cfgd" id="history" value={tab}>
            <Panel aria-labelledby="hist">
              <PanelHeader
                id="hist"
                title="Revision history"
                description="Every revision is kept. A rollback is a new revision with an earlier value."
              />
              <History s={s} e={e} />
            </Panel>
          </TabPanel>
          <TabPanel idBase="cfgd" id="compare" value={tab}>
            <Panel aria-labelledby="cmp">
              <PanelHeader id="cmp" title="Compare revisions" />
              <PanelBody>
                <Compare e={e} />
              </PanelBody>
            </Panel>
          </TabPanel>
          <TabPanel idBase="cfgd" id="audit" value={tab}>
            <RecentAudit
              s={s}
              title="Audit history for this key"
              filter={(a) => a.target === e.key || a.target.startsWith(`${e.key} `)}
              limit={20}
            />
          </TabPanel>
        </div>
        <Panel aria-labelledby="meta">
          <PanelHeader id="meta" title="Definition" />
          <PanelBody>
            <dl className="kv">
              <dt>Effective value</dt>
              <dd className="mono">{displayValue(e)}</dd>
              <dt>Source</dt>
              <dd>{sourceText(e)}</dd>
              <dt>Type</dt>
              <dd>
                {e.type}
                {e.unit ? ` (${e.unit})` : ""}
              </dd>
              <dt>Allowed</dt>
              <dd>
                {e.allowed
                  ? e.allowed.join(", ")
                  : e.min !== undefined
                    ? `${e.min} to ${e.max}`
                    : e.type === "boolean"
                      ? "true, false"
                      : "—"}
              </dd>
              <dt>Safe default</dt>
              <dd className="mono">
                {e.safeDefault ?? `none (${e.openDecision ?? "owner decision"})`}
              </dd>
              <dt>Owner</dt>
              <dd>{ROLES[e.ownerRole].label}</dd>
              <dt>Scopes</dt>
              <dd>{e.scopes.join(", ")}</dd>
              <dt>Override and lock</dt>
              <dd>
                {e.lock ? (
                  <>
                    <Badge tone="neutral">locked</Badge> <span className="block">{e.lock}</span>
                  </>
                ) : e.scopes.length > 1 ? (
                  `Lower scopes may override within the platform bound (${e.scopes.slice(1).join(", ")})`
                ) : (
                  "Platform only; no override"
                )}
              </dd>
              <dt>Change effect</dt>
              <dd>{EFFECT[e.changeEffect]}</dd>
              <dt>Governed by</dt>
              <dd>
                {rows.length ? (
                  rows.map((r) => (
                    <span key={r} className="flex items-center gap-2" style={{ marginBottom: 4 }}>
                      <ClassChip cls={matrixRow(r).cls} /> <RowRef row={r} />
                      <span className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                        {r === e.tightenRow ? "tighten" : r === e.broadenRow ? "broaden" : "change"}
                      </span>
                    </span>
                  ))
                ) : (
                  <UnavailableReason id="norow">
                    No matrix row yet (OD-33); read-only.
                  </UnavailableReason>
                )}
              </dd>
              <dt>Security-sensitive</dt>
              <dd>{e.securitySensitive ? "Yes" : "No"}</dd>
              <dt>Audit policy</dt>
              <dd>Every change and every refusal is recorded</dd>
            </dl>
          </PanelBody>
        </Panel>
      </div>
    </div>
  );
}
