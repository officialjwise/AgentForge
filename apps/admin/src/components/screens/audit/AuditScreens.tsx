"use client";

import { FileDown, Link2Off, PenOff } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Alert, Button, EmptyState, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { CLASS_LABEL, matrixRow } from "@/domain/matrix";
import type { AuditEntry } from "@/domain/types";
import { formatUtc } from "@/lib/format";
import {
  actions,
  actorOf,
  auditScope,
  usePreviewState,
  type PreviewState,
} from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { ClassChip, PageHeader, StateBadge } from "../../ui/kit";
import { staffName, visibleAudit } from "../common";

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
            summary: (
              <p>
                Exports use a fixed schema of operational metadata, are scanned for content and
                secret patterns before release, and need approval by a Platform Owner or Security
                Administrator.
              </p>
            ),
            confirmLabel: "Confirm and propose",
            run: (reason) =>
              actions.propose({
                kind: "audit_export",
                row: 50,
                title: `Audit export: ${scope}`,
                summary: "Fixed-schema export of audit metadata.",
                reason,
                target: { kind: "export", id: `export-${Date.now()}`, label: scope },
              }),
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
  const params = useSearchParams();
  if (!s) return null;
  const scope = auditScope(s);
  const all = visibleAudit(s);
  const actors = Array.from(new Set(all.map((e) => e.actorId)));
  const actorParam = params.get("actor");
  const columns: GridColumn<AuditEntry>[] = [
    {
      id: "record",
      header: "Record",
      minWidth: "18rem",
      sort: (e) => e.action,
      cell: (e) => (
        <span className="block">
          <Link href={`/audit/${e.id}`} className="font-medium">
            {e.action}
          </Link>
          <span className="block subtle break-anywhere" style={{ fontSize: "var(--af-text-xs)" }}>
            <span className="mono">{e.id}</span> · {e.target}
          </span>
        </span>
      ),
    },
    {
      id: "actor",
      header: "Actor and role",
      sort: (e) => staffName(s, e.actorId),
      cell: (e) => (
        <span className="block">
          {staffName(s, e.actorId)}
          <span className="block subtle" style={{ fontSize: "var(--af-text-xs)" }}>
            {e.roleInEffect}
          </span>
        </span>
      ),
    },
    { id: "class", header: "Class", sort: (e) => e.cls, cell: (e) => <ClassChip cls={e.cls} /> },
    {
      id: "code",
      header: "Code",
      defaultHidden: true,
      sort: (e) => e.code,
      cell: (e) => <span className="mono subtle">{e.code}</span>,
      nowrap: true,
    },
    {
      id: "correlation",
      header: "Correlation",
      defaultHidden: true,
      cell: (e) => <CopyValue value={e.correlationId} max="8rem" />,
    },
    {
      id: "outcome",
      header: "Outcome",
      sort: (e) => e.outcome,
      cell: (e) => <StateBadge state={e.outcome} />,
    },
    {
      id: "time",
      header: "Time",
      sort: (e) => e.seq,
      nowrap: true,
      cell: (e) => <span className="mono subtle">{formatUtc(e.at)}</span>,
    },
  ];
  return (
    <div className="stack">
      <PageHeader
        panelId="audit"
        title="Audit trail"
        lede="Every administration decision, allowed or denied: actor, role in effect, class, reason, target, before and after (never content), correlation ID and outcome."
        actions={
          <ExportButton
            s={s}
            scope={scope === "all" ? "filtered platform records" : "my records"}
          />
        }
      />
      <p className="notice-line" role="note">
        <Link2Off size={14} aria-hidden="true" />
        <span>
          <strong>Chain and anchor status: not available.</strong> The platform trail is
          hash-chained with heads anchored outside the administration plane (3C). These fixture
          records prove nothing about integrity.
        </span>
      </p>
      <Panel aria-labelledby="audit-t" className="panel-flush">
        <PanelHeader
          id="audit-t"
          title={scope === "all" ? "All records" : "Your records"}
          description={
            scope === "all"
              ? `${all.length} records, newest first.`
              : "Your role reads only its own records (matrix row 49)."
          }
        />
        <DataGrid
          caption="Audit records"
          rows={all}
          columns={columns}
          rowKey={(e) => e.id}
          searchText={(e) =>
            `${e.id} ${e.action} ${e.target} ${e.code} ${e.reason ?? ""} ${e.correlationId}`
          }
          searchPlaceholder="Action, target, code or ID"
          initialSort={{ id: "time", dir: "desc" }}
          initialFilters={actorParam && scope === "all" ? { actor: actorParam } : undefined}
          pageSize={25}
          filters={[
            {
              id: "outcome",
              label: "Outcome",
              options: Array.from(new Set(all.map((e) => e.outcome))).map((o) => ({
                value: o,
                label: o,
              })),
              test: (e, v) => e.outcome === v,
            },
            {
              id: "class",
              label: "Class",
              options: Array.from(new Set(all.map((e) => e.cls))).map((c) => ({
                value: c,
                label: c,
              })),
              test: (e, v) => e.cls === v,
            },
            ...(scope === "all"
              ? [
                  {
                    id: "actor",
                    label: "Actor",
                    options: actors.map((a) => ({ value: a, label: staffName(s, a) })),
                    test: (e: AuditEntry, v: string) => e.actorId === v,
                  },
                ]
              : []),
          ]}
          rowActions={(e) => [
            { label: "Open record", href: `/audit/${e.id}` },
            ...(e.approvalId
              ? [{ label: `Open approval ${e.approvalId}`, href: `/approvals/${e.approvalId}` }]
              : []),
          ]}
          rowTone={(e) =>
            e.outcome === "denied" || e.outcome === "refused" ? "warning" : undefined
          }
          stateLabel="the audit trail"
          empty={{ title: "No record matches", body: "Clear a filter to see more." }}
        />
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
      <EmptyState
        title={e ? "Not in your scope" : "Record not found"}
        headingLevel={1}
        actions={<Link href="/audit">Audit trail</Link>}
      >
        {e
          ? "Your role reads only its own audit records (matrix row 49)."
          : `There is no record ${id} in the preview data.`}
      </EmptyState>
    );
  }
  const approval = e.approvalId ? s.approvals.find((a) => a.id === e.approvalId) : undefined;
  return (
    <div className="stack">
      <PageHeader
        panelId="audit"
        eyebrow={<span className="mono">{e.id}</span>}
        title={e.action}
        lede={`${e.target} · ${formatUtc(e.at)}`}
        actions={<StateBadge state={e.outcome} />}
      />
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
              <dd>
                {e.row ? (
                  <>
                    <span className="mono">row {e.row}</span> · {matrixRow(e.row).action}
                  </>
                ) : (
                  "None"
                )}
              </dd>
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
              <dd>
                {approval ? (
                  <Link href={`/approvals/${approval.id}`}>
                    {approval.id} · {approval.title}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
              <dt>Correlation ID</dt>
              <dd className="mono">{e.correlationId}</dd>
              <dt>Chain</dt>
              <dd className="flex items-center gap-2">
                <Link2Off size={14} aria-hidden="true" /> Not available in the preview (3C)
              </dd>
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
                onClick={() =>
                  setOutcome(actions.attempt(`Edit or delete audit record ${e.id}`, 52, e.id))
                }
              >
                <PenOff size={16} aria-hidden="true" /> Edit or delete this record
              </Button>
              <p
                className="subtle"
                style={{ fontSize: "var(--af-text-xs)", marginTop: "0.375rem" }}
              >
                Offered only to show the refusal: disabling or rewriting audit is class D for every
                role (row 52).
              </p>
            </div>
            {outcome ? (
              <Alert tone="danger" title="Refused: prohibited in every configuration (class D)">
                {outcome.message}{" "}
                {outcome.auditId ? (
                  <Link href={`/audit/${outcome.auditId}`}>
                    The refusal is record {outcome.auditId}.
                  </Link>
                ) : null}
              </Alert>
            ) : null}
          </PanelBody>
        </Panel>
      </div>
    </div>
  );
}
