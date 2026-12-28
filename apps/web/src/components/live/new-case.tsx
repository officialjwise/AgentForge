"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Dialog,
  Panel,
  PanelBody,
  PanelHeader,
  TextAreaField,
  TextField,
} from "@agentforge/ui/react";
import { createCase, type Case } from "@/api/cases";
import { apiClient } from "@/api/client";
import { ProblemNotice } from "@/components/ProblemNotice";
import { PageHeader } from "@/components/workspace/page-parts";
import {
  EMPTY_SCOPE,
  SCOPE_FIELDS,
  scopeFieldErrors,
  scopeTerms,
  validateScope,
  type ScopeDraft,
  type ScopeErrors,
} from "@/lib/case-scope";
import { allows } from "@/lib/live-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import { UNSAFE_TEXT } from "@/lib/text-rules";
import { PlanFull, ScopeFields, useSend } from "./case-parts";
import { useLiveOrganization } from "./settings/organization";
import { LiveProblem } from "./settings/shared";

export const CASE_TITLE_MAX = 200;
export const CASE_DESCRIPTION_MAX = 4000;

interface CaseDraft extends ScopeDraft {
  title: string;
  description: string;
}
type CaseErrors = ScopeErrors & { title?: string; description?: string };
const EMPTY: CaseDraft = { title: "", description: "", ...EMPTY_SCOPE };
const FIELDS = ["title", "description", ...SCOPE_FIELDS] as const;

function validate(draft: CaseDraft): CaseErrors {
  const errors: CaseErrors = validateScope(draft);
  const title = draft.title.trim();
  if (!title) errors.title = "Enter a title.";
  else if (UNSAFE_TEXT.test(title)) errors.title = "Remove the characters that can’t be shown.";
  if (UNSAFE_TEXT.test(draft.description.replace(/\n/g, "")))
    errors.description = "Remove the characters that can’t be shown. Line breaks are fine.";
  return errors;
}

/** The server's refusals that belong to a field, or null. */
function fieldErrors(problem: Problem): CaseErrors | null {
  const errors: CaseErrors = scopeFieldErrors(problem, "/scope");
  if (problem.code === "request.validation_failed")
    for (const { pointer } of describeProblem(problem).fields) {
      if (pointer === "/title") errors.title = "This title can’t be accepted.";
      if (pointer === "/description") errors.description = "This description can’t be accepted.";
    }
  return Object.keys(errors).length ? errors : null;
}

/**
 * `/{org}/investigations/new`. Opening a case doesn't put the person who opens it in it: somebody
 * who can't read it afterwards is told so here, since its page would answer "not found".
 */
export function LiveNewCase() {
  const m = useLiveOrganization();
  const router = useRouter();
  const [draft, setDraft] = useState<CaseDraft>(EMPTY);
  const [errors, setErrors] = useState<CaseErrors>({});
  const [opened, setOpened] = useState<Case | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const list = `/${m.slug}/investigations`;
  const { busy, problem, send } = useSend<Case>((c) => {
    if (c.permissions.includes("case.read")) router.push(`${list}/${c.id}`);
    else setOpened(c);
  });
  const dirty = !opened && FIELDS.some((f) => draft[f] !== EMPTY[f]);
  const personal = m.governance === "personal";
  // The refusals the fields themselves show; the others are shown below the form.
  const refused = problem ? fieldErrors(problem) : null;
  const shown = { ...refused, ...errors };

  useEffect(() => {
    if (!dirty || busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  if (!allows(m, "case.create"))
    return (
      <div className="stack" style={{ maxWidth: "46rem" }}>
        <PageHeader title="New case" />
        <Alert tone="warning" title="You can’t open cases with this role">
          An owner or a security administrator of {m.name} can open one.
        </Alert>
      </div>
    );
  if (opened) return <Opened value={opened} list={list} />;

  function onOpen(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const found = validate(draft);
    setErrors(found);
    const first = FIELDS.find((f) => found[f]);
    if (first) {
      document.getElementById(`case-${first}`)?.focus();
      return;
    }
    const description = draft.description.trim();
    const body = {
      title: draft.title.trim(),
      ...(description ? { description } : {}),
      scope: scopeTerms(draft),
    };
    void send(JSON.stringify(body), (key) => createCase(apiClient(), m.id, body, key));
  }
  const edit = (change: Partial<CaseDraft>) => {
    setDraft((d) => ({ ...d, ...change }));
    setErrors({});
  };

  return (
    <div className="stack" style={{ maxWidth: "46rem" }}>
      <PageHeader
        title="New case"
        lede="A case says why evidence is looked at, which evidence that is, and who may do it."
      />
      <form onSubmit={onOpen} noValidate>
        <Panel>
          <PanelHeader
            title="The case"
            description="Only the people in the case and security administrators see its title and description."
          />
          <PanelBody>
            <div className="stack" style={{ gap: "1.25rem" }}>
              <TextField
                id="case-title"
                label="Title"
                value={draft.title}
                error={shown.title}
                required
                maxLength={CASE_TITLE_MAX}
                autoComplete="off"
                onChange={(e) => edit({ title: e.target.value })}
              />
              <TextAreaField
                id="case-description"
                label="Description (optional)"
                hint={`${draft.description.length} of ${CASE_DESCRIPTION_MAX} characters.`}
                rows={4}
                maxLength={CASE_DESCRIPTION_MAX}
                value={draft.description}
                error={shown.description}
                onChange={(e) => edit({ description: e.target.value })}
              />
            </div>
          </PanelBody>
          <PanelHeader
            title="Scope"
            description="What the case may look at. A lead or a security administrator can change it later."
          />
          <PanelBody>
            <div className="stack" style={{ gap: "1.25rem" }}>
              <ScopeFields
                draft={draft}
                errors={shown}
                startHint={
                  personal
                    ? "Leave it empty to begin with this workspace."
                    : allows(m, "case.handover.read")
                      ? "Leave it empty to begin when this stopped being a personal workspace. An earlier start makes a case that stays closed until a handover is approved."
                      : "Leave it empty for no start."
                }
                onDraft={edit}
              />
              <Alert tone="info" title="Not available yet">
                Evidence itself, and limiting a case to single records, come with the connection to
                the evidence vault. The case, its scope and its people work now.
              </Alert>
              {personal ? null : (
                <p className="text-sm muted" style={{ margin: 0 }}>
                  Opening a case doesn’t put you in it. A security administrator adds the people who
                  work on it, and nobody can add themselves.
                </p>
              )}
              {problem && !refused ? <Refused problem={problem} /> : null}
            </div>
          </PanelBody>
          <div className="form-actions">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => (dirty ? setConfirmLeave(true) : router.push(list))}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" pending={busy}>
              {busy ? "Opening…" : "Open case"}
            </Button>
          </div>
        </Panel>
      </form>
      <Dialog
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        titleId="leave-case-title"
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmLeave(false)}>
              Keep editing
            </Button>
            <Button variant="danger" onClick={() => router.push(list)}>
              Discard case
            </Button>
          </>
        }
      >
        <h2 id="leave-case-title" className="af-panel-title">
          Discard this case?
        </h2>
        <p className="af-panel-description">It isn’t open yet. Leaving now throws it away.</p>
      </Dialog>
    </div>
  );
}

function Refused({ problem }: { problem: Problem }) {
  if (problem.code === "entitlement.limit_reached") return <PlanFull problem={problem} />;
  if (problem.code === "quota.exceeded")
    return (
      <ProblemNotice
        view={{
          ...describeProblem(problem),
          title: "No more cases can be opened here",
          message:
            "The organization has as many cases as AgentForge keeps for one, closed cases included.",
        }}
      />
    );
  return <LiveProblem problem={problem} />;
}

/** A case that exists and that the person who opened it can't read. */
function Opened({ value: c, list }: { value: Case; list: string }) {
  return (
    <div className="stack" style={{ maxWidth: "46rem" }}>
      <PageHeader title={c.awaiting_handover ? "The case is waiting" : "The case is open"} />
      <Panel>
        <PanelBody>
          <div className="stack" role="status">
            {c.awaiting_handover ? (
              <p style={{ margin: 0 }}>
                “{c.title}” looks back into the time when this was a personal workspace, so it is
                closed to everybody until a handover is approved. It is listed under “Cases from the
                personal workspace” for those who may ask for one.
              </p>
            ) : (
              <p style={{ margin: 0 }}>
                “{c.title}” exists, and you aren’t in it, so you can’t open its page. Ask a security
                administrator to add the people who work on it, you included if you need to see it.
              </p>
            )}
            <p className="text-sm muted" style={{ margin: 0 }}>
              Case ID: <span className="af-mono break-anywhere">{c.id}</span>
            </p>
          </div>
        </PanelBody>
      </Panel>
      <div>
        <Link href={list} className="af-btn" data-variant="secondary">
          All investigations
        </Link>
      </div>
    </div>
  );
}
