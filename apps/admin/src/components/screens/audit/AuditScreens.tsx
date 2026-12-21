"use client";

import { FileDown, Link2Off, PenOff } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Alert, Button, DataTable, EmptyState, Panel, PanelBody, PanelHeader, SelectField, TextField } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { CLASS_LABEL, matrixRow } from "@/domain/matrix";
import { formatUtc } from "@/lib/format";
import { actions, actorOf, auditScope, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { ClassChip, PageHeader, StateBadge, StateGate } from "../../ui/kit";
import { staffName, visibleAudit } from "../common";

const PAGE = 10;

function ExportButton({ s, scope }: { s: PreviewState; scope: string }) {
  const me = actorOf(s);
  const dlg = useActionDialog();
  return (
    <>
      <GuardedButton
        size="md"
        decision={decideInitiate(me, 50)}
        attempt={() => actions.attempt(`Request audit export (${scope})`, 50, scope)}
        onAllowed={() =>
          dlg.open({
            title: `Request audit export: ${scope}`,
            cls: "B",
            row: 50,
            summary: <p>Exports use a fixed schema of operational metadata, are scanned for content and secret patterns before release, and need approval by a Platform Owner or Security Administrator.</p>,
            confirmLabel: "Confirm and propose",
            run: (reason) => actions.propose({ kind: "audit_export", row: 50, title: `Audit export: ${scope}`, summary: "Fixed-schema export of audit metadata.", reason, target: { kind: "export", id: `export-${Date.now()}`, label: scope } }),
          })
        }
      >
        <FileDown size={16} aria-hidden="true" /> Request export
      </GuardedButton>
      {dlg.element}
    </>
  );
}

export function AuditList() {
  const s = usePreviewState();
  const [q, setQ] = useState("");
  const [outcome, setOutcome] = useState("any");
  const [actor, setActor] = useState("any");
  const [cls, setCls] = useState("any");
  const [page, setPage] = useState(0);
  if (!s) return null;
  const scope = auditScope(s);
  const all = visibleAudit(s);
  const rows = all.filter(
    (e) =>
      (outcome === "any" || e.outcome === outcome) &&
      (actor === "any" || e.actorId === actor) &&
      (cls === "any" || e.cls === cls) &&
      `${e.id} ${e.action} ${e.target} ${e.code} ${e.reason ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * PAGE, current * PAGE + PAGE);
  const actors = Array.from(new Set(all.map((e) => e.actorId)));
  return (
    <div className="stack">
      <PageHeader
        panelId="audit"
        title="Audit trail"
        lede="Every administration decision, allowed or denied: actor, role in effect, class, reason, target, before and after (never content), correlation ID and outcome."
        actions={<ExportButton s={s} scope={scope === "all" ? "filtered platform records" : "my records"} />}
      />
      <Alert tone="info" title="Chain and anchor status: not available">
        The platform trail is hash-chained and its heads are anchored outside the administration plane (3C). The preview has no chain;
        records here are a local fixture and prove nothing about integrity.
      </Alert>
      <Panel aria-labelledby="audit-t">
        <PanelHeader id="audit-t" title={scope === "all" ? "All records" : "Your records"} description={scope === "all" ? `${rows.length} of ${all.length} records match.` : "Your role reads only its own records (matrix row 49)."} />
        <div className="toolbar" style={{ padding: "0 var(--af-panel-padding) var(--af-space-4)" }}>
          <TextField label="Search" type="search" placeholder="Action, target, code, ID" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
          <SelectField label="Outcome" value={outcome} onChange={(e) => { setOutcome(e.target.value); setPage(0); }}>
            <option value="any">Any outcome</option>
            {["executed", "proposed", "approved", "rejected", "denied", "refused", "cancelled", "allowed", "viewed"].map((o) => <option key={o} value={o}>{o}</option>)}
          </SelectField>
          <SelectField label="Class" value={cls} onChange={(e) => { setCls(e.target.value); setPage(0); }}>
            <option value="any">Any class</option>
            {["routine", "A", "B", "C", "D", "consent", "ceremony"].map((c) => <option key={c} value={c}>{c}</option>)}
          </SelectField>
          {scope === "all" ? (
            <SelectField label="Actor" value={actor} onChange={(e) => { setActor(e.target.value); setPage(0); }}>
              <option value="any">Anyone</option>
              {actors.map((a) => <option key={a} value={a}>{staffName(s, a)}</option>)}
            </SelectField>
          ) : null}
        </div>
        <StateGate label="the audit trail" emptyTitle="No records" emptyBody="Nothing has been recorded yet.">
          {shown.length === 0 ? (
            <EmptyState title="No record matches" headingLevel={3}>Clear a filter to see more.</EmptyState>
          ) : (
            <>
              <DataTable caption="Audit records">
                <thead>
                  <tr>
                    <th scope="col">Record</th>
                    <th scope="col">Actor and role</th>
                    <th scope="col">Class</th>
                    <th scope="col">Outcome</th>
                    <th scope="col">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((e) => (
                    <tr key={e.id}>
                      <td style={{ minWidth: "16rem" }}>
                        <Link href={`/audit/${e.id}`} className="font-medium">{e.action}</Link>
                        <span className="block subtle break-anywhere" style={{ fontSize: "var(--af-text-xs)" }}><span className="mono">{e.id}</span> · {e.target}</span>
                      </td>
                      <td>
                        {staffName(s, e.actorId)}
                        <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>{e.roleInEffect}</span>
                      </td>
                      <td><ClassChip cls={e.cls} /></td>
                      <td><StateBadge state={e.outcome} /></td>
                      <td className="tabular" style={{ whiteSpace: "nowrap" }}>{formatUtc(e.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              <nav aria-label="Pagination" className="flex items-center justify-between gap-3" style={{ padding: "var(--af-space-3) var(--af-panel-padding)" }}>
                <span className="muted tabular">Page {current + 1} of {pages}</span>
                <span className="actions">
                  <Button size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</Button>
                  <Button size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</Button>
                </span>
              </nav>
            </>
          )}
        </StateGate>
      </Panel>
    </div>
  );
}

export function AuditDetail({ id }: { id: string }) {
  const s = usePreviewState();
  const [outcome, setOutcome] = useState<ReturnType<typeof actions.attempt> | null>(null);
  if (!s) return null;
  const e = s.audit.find((x) => x.id === id);
  const visible = e && (auditScope(s) === "all" || e.actorId === actorOf(s).id);
  if (!e || !visible) {
    return (
      <EmptyState title={e ? "Not in your scope" : "Record not found"} headingLevel={1} actions={<Link href="/audit">Audit trail</Link>}>
        {e ? "Your role reads only its own audit records (matrix row 49)." : `There is no record ${id} in the preview data.`}
      </EmptyState>
    );
  }
  const approval = e.approvalId ? s.approvals.find((a) => a.id === e.approvalId) : undefined;
  return (
    <div className="stack">
      <PageHeader panelId="audit" eyebrow={<span className="mono">{e.id}</span>} title={e.action} lede={`${e.target} · ${formatUtc(e.at)}`} actions={<StateBadge state={e.outcome} />} />
      <div className="split">
        <Panel aria-labelledby="rec">
          <PanelHeader id="rec" title="Record" />
          <PanelBody>
            <dl className="kv">
              <dt>Sequence</dt>
              <dd className="tabular">{e.seq}</dd>
              <dt>Actor</dt>
              <dd>{staffName(s, e.actorId)}</dd>
              <dt>Role in effect</dt>
              <dd>{e.roleInEffect}</dd>
              <dt>Matrix row</dt>
              <dd>{e.row ? <><span className="mono">row {e.row}</span> · {matrixRow(e.row).action}</> : "None"}</dd>
              <dt>Class</dt>
              <dd>{CLASS_LABEL[e.cls] ?? e.cls}</dd>
              <dt>Decision code</dt>
              <dd className="mono">{e.code}</dd>
              <dt>Reason</dt>
              <dd>{e.reason ?? "—"}</dd>
              <dt>Before</dt>
              <dd className="mono break-anywhere">{e.before ?? "—"}</dd>
              <dt>After</dt>
              <dd className="mono break-anywhere">{e.after ?? "—"}</dd>
              <dt>Approval</dt>
              <dd>{approval ? <Link href={`/approvals/${approval.id}`}>{approval.id} · {approval.title}</Link> : "—"}</dd>
              <dt>Correlation ID</dt>
              <dd className="mono">{e.correlationId}</dd>
              <dt>Chain</dt>
              <dd className="flex items-center gap-2"><Link2Off size={14} aria-hidden="true" /> Not available in the preview (3C)</dd>
            </dl>
          </PanelBody>
        </Panel>
        <Panel aria-labelledby="ops">
          <PanelHeader id="ops" title="Actions" description="Audit records are append-only." />
          <PanelBody className="stack" style={{ gap: "0.75rem" }}>
            <ExportButton s={s} scope={`record ${e.id}`} />
            <div>
              <Button
                size="md"
                onClick={() => setOutcome(actions.attempt(`Edit or delete audit record ${e.id}`, 52, e.id))}
              >
                <PenOff size={16} aria-hidden="true" /> Edit or delete this record
              </Button>
              <p className="subtle" style={{ fontSize: "var(--af-text-xs)", marginTop: "0.375rem" }}>
                Offered only to show the refusal: disabling or rewriting audit is class D for every role (row 52).
              </p>
            </div>
            {outcome ? (
              <Alert tone="danger" title="Refused: prohibited in every configuration (class D)">
                {outcome.message}{" "}
                {outcome.auditId ? <Link href={`/audit/${outcome.auditId}`}>The refusal is record {outcome.auditId}.</Link> : null}
              </Alert>
            ) : null}
          </PanelBody>
        </Panel>
      </div>
    </div>
  );
}
