"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { changeCaseScope, getCase, type Case, type CaseScope } from "@/api/cases";
import { apiClient } from "@/api/client";
import { Time } from "@/components/Time";
import { DetailList } from "@/components/workspace/page-parts";
import {
  rebaseScope,
  SCOPE_FIELDS,
  scopeChanged,
  scopeDraft,
  scopeFieldErrors,
  scopeTerms,
  validateScope,
  type ScopeDraft,
  type ScopeErrors,
} from "@/lib/case-scope";
import { CASE_PURPOSES, caseReason, caseReasonError, scopePeriod } from "@/lib/live-cases";
import { allows } from "@/lib/live-sections";
import type { Problem } from "@/lib/problems";
import { ConfirmFirst, ReasonField, ScopeFields } from "./case-parts";
import { useLiveOrganization } from "./settings/organization";
import { LiveProblem, useNow } from "./settings/shared";

const personName = (p: { name: string | null }) => p.name ?? "someone with no name on record";

/** What a case may look at, and changing it for those the case's `permissions` allow. */
export function CaseScopePanel({ value: c, onChanged }: { value: Case; onChanged: () => void }) {
  const now = useNow();
  const [editing, setEditing] = useState(false);
  const { scope } = c;
  const mayChange = c.status === "open" && c.permissions.includes("case.scope.update");
  if (editing)
    return <ChangeScope value={c} onChanged={onChanged} onCancel={() => setEditing(false)} />;
  return (
    <Panel>
      <PanelHeader
        title="Scope"
        description="What this case may look at. Nothing outside it can be read here."
        actions={
          mayChange ? (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              Change scope…
            </Button>
          ) : undefined
        }
      />
      <PanelBody>
        <DetailList
          items={[
            { term: "Purpose", value: CASE_PURPOSES[scope.purpose] },
            {
              term: "Evidence sources",
              value: <span className="af-mono break-anywhere">{scope.source_ids.join(", ")}</span>,
            },
            { term: "Evidence received", value: scopePeriod(scope) },
            ...(scope.evidence_ranges
              ? [
                  {
                    term: "Only these records",
                    value: (
                      <span className="af-mono break-anywhere">
                        {scope.evidence_ranges
                          .map((r) => `${r.first_evidence_id} to ${r.last_evidence_id}`)
                          .join(", ")}
                      </span>
                    ),
                  },
                ]
              : []),
            {
              term: "Last changed",
              value: (
                <>
                  <Time iso={scope.changed_at} now={now} /> by {personName(scope.changed_by)}
                </>
              ),
            },
            ...(scope.reason ? [{ term: "Reason", value: scope.reason }] : []),
            {
              term: "Case ID",
              value: <span className="af-mono break-anywhere">{c.id}</span>,
            },
          ]}
        />
      </PanelBody>
    </Panel>
  );
}

/**
 * Changing the scope against the revision it was read at; a newer one is a 412. "Reload and keep my
 * changes" reads the case and puts the draft on top of it. A scope limited to single records keeps
 * that limit: the form says so, and sends it back, since leaving it out would widen the case.
 */
function ChangeScope({
  value: c,
  onChanged,
  onCancel,
}: {
  value: Case;
  onChanged: () => void;
  onCancel: () => void;
}) {
  const m = useLiveOrganization();
  const [base, setBase] = useState<CaseScope>(c.scope);
  const [draft, setDraft] = useState<ScopeDraft>(() => scopeDraft(c.scope));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<ScopeErrors & { reason?: string }>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [rebased, setRebased] = useState(false);
  const changed = scopeChanged(draft, base);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (busy || !changed) return;
    setProblem(null);
    const noReason = caseReasonError(reason);
    const found = { ...validateScope(draft, base), ...(noReason ? { reason: noReason } : {}) };
    setErrors(found);
    const first = [...SCOPE_FIELDS, "reason" as const].find((f) => found[f]);
    if (first) {
      document.getElementById(first === "reason" ? "scope-reason" : `case-${first}`)?.focus();
      return;
    }
    setBusy(true);
    const body = { ...scopeTerms(draft, base), reason: caseReason(reason) };
    const result = await changeCaseScope(apiClient(), m.id, c.id, base.revision, body);
    setBusy(false);
    if (result.ok) {
      onChanged();
      return;
    }
    const refused = scopeFieldErrors(result.problem);
    const field = SCOPE_FIELDS.find((f) => refused[f]);
    if (field) {
      setErrors(refused);
      document.getElementById(`case-${field}`)?.focus();
    } else setProblem(result.problem);
  }

  async function readAgain() {
    setBusy(true);
    const result = await getCase(apiClient(), m.id, c.id);
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    // Closed or taken away meanwhile: the page shows that instead of a form that can't be saved.
    if (result.data.status === "closed" || !result.data.permissions.includes("case.scope.update")) {
      onChanged();
      return;
    }
    setDraft((d) => rebaseScope(d, base, result.data.scope));
    setBase(result.data.scope);
    setProblem(null);
    setRebased(true);
  }

  return (
    <form onSubmit={(e) => void onSave(e)} noValidate>
      <Panel>
        <PanelHeader
          title="Change scope"
          description="The new scope replaces the one the case has. The earlier one stays on record."
        />
        <PanelBody>
          <div className="stack" style={{ gap: "1.25rem" }}>
            <ConfirmFirst>
              Changing a scope takes a recent second factor. Confirm before you fill this in: it
              leaves this page for a moment.
            </ConfirmFirst>
            <Alert tone="warning" title="The case’s evidence becomes unavailable for a while">
              Nothing can be read until the evidence store has confirmed the new scope. Open export
              requests lapse.
            </Alert>
            <ScopeFields
              draft={draft}
              errors={errors}
              startHint={
                m.governance === "personal"
                  ? "Leave it empty to begin with this workspace."
                  : allows(m, "case.handover.read")
                    ? "Leave it empty to begin when this stopped being a personal workspace. Looking further back takes a case of its own."
                    : "Leave it empty for no start."
              }
              onDraft={(d) => {
                setDraft((was) => ({ ...was, ...d }));
                setErrors({});
              }}
            />
            {base.evidence_ranges ? (
              <Alert tone="info" title="The case is also limited to single records">
                That limit stays as it is. Changing it isn’t available here yet.
              </Alert>
            ) : (
              <p className="text-sm muted" style={{ margin: 0 }}>
                Limiting a case to single records isn’t available here yet.
              </p>
            )}
            <ReasonField
              id="scope-reason"
              hint="Kept with the case’s history."
              value={reason}
              error={errors.reason}
              onChange={(text) => {
                setReason(text);
                setErrors({});
              }}
            />
            {problem?.code === "precondition.failed" ? (
              <Alert
                tone="warning"
                title="The scope changed elsewhere"
                actions={
                  <Button size="sm" variant="secondary" onClick={() => void readAgain()}>
                    Reload and keep my changes
                  </Button>
                }
              >
                Someone else changed it after you opened it, so yours was not saved. Reload to see
                theirs; the fields you changed keep what you typed.
              </Alert>
            ) : problem ? (
              <LiveProblem problem={problem} />
            ) : null}
            {rebased ? (
              <Alert tone="info" title="Updated to the latest scope">
                Fields you had not changed now show the newer values, and your own changes are kept.
                Check them, then save again.
              </Alert>
            ) : null}
          </div>
        </PanelBody>
        <div className="form-actions">
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" pending={busy} disabled={!changed}>
            {busy ? "Saving…" : "Save scope"}
          </Button>
        </div>
      </Panel>
    </form>
  );
}
