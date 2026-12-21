"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Dialog,
  Panel,
  PanelBody,
  PanelHeader,
  SelectField,
  TextAreaField,
  TextField,
} from "@agentforge/ui/react";
import { withPreview, type PreviewParams } from "@/lib/preview";
import { validateProject, slugify, type ProjectDraft, type ProjectErrors } from "@/lib/project-form";

const EMPTY: ProjectDraft = { name: "", slug: "", description: "", visibility: "private" };

/**
 * Project creation form. Everything the design asks of a form is here: persistent labels, hint text,
 * inline validation after the first submit, then live, an error summary that links to the fields, pending state
 * with duplicate-submit protection, an unsaved-change warning, and a clear Save/Cancel pair.
 * Submission is a fixture: nothing is sent or stored, and the result says so (no fabricated success).
 */
export function NewProjectForm({
  existingSlugs,
  preview,
}: {
  existingSlugs: readonly string[];
  preview: PreviewParams;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<ProjectDraft>(EMPTY);
  const [slugTouched, setSlugTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dirty = !done && (draft.name !== "" || draft.slug !== "" || draft.description !== "" || draft.visibility !== "private");
  const errors: ProjectErrors = validateProject(draft, existingSlugs);
  const errorCount = Object.keys(errors).length;
  // Errors appear after the first submit attempt, then update live as the person fixes them. Showing
  // them on blur would shift the layout under the pointer and could swallow the click on Submit.
  const show = (field: keyof ProjectDraft) => (submitted ? errors[field] : undefined);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function update<K extends keyof ProjectDraft>(field: K, value: ProjectDraft[K]) {
    setDraft((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "name" && !slugTouched) next.slug = slugify(String(value));
      return next;
    });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setSubmitted(true);
    if (errorCount > 0) {
      // Move focus to the summary so the errors are announced and reachable.
      queueMicrotask(() => summaryRef.current?.focus());
      return;
    }
    setPending(true);
    timer.current = setTimeout(() => {
      setPending(false);
      setDone(true);
    }, 700);
  }

  function leave() {
    router.push(withPreview("/projects", preview));
  }

  if (done) {
    return (
      <Panel>
        <PanelHeader title="Preview complete" description="This was an isolated fixture preview." />
        <PanelBody>
          <div className="stack" style={{ gap: "1rem" }}>
            <Alert tone="info" title="Nothing was created">
              This preview has no backend, so no project was saved. When the API integration (3D-4)
              is in place, this step creates <span className="af-mono">{draft.slug}</span> through the
              authorized API and the server decides whether you may create it.
            </Alert>
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => {
                setDraft(EMPTY);
                setSlugTouched(false);
                setSubmitted(false);
                setDone(false);
              }}>
                Start over
              </Button>
              <Button variant="ghost" onClick={leave}>
                Back to projects
              </Button>
            </div>
          </div>
        </PanelBody>
      </Panel>
    );
  }

  return (
    <>
      <form onSubmit={onSubmit} noValidate aria-describedby={submitted && errorCount ? "form-errors" : undefined}>
        <Panel>
          <PanelHeader title="Project details" description="You can change all of this later." />
          <PanelBody>
            <div className="stack" style={{ gap: "1.25rem" }}>
              {submitted && errorCount > 0 ? (
                <div ref={summaryRef} id="form-errors" tabIndex={-1} className="outline-none">
                  <Alert tone="danger" title={`Fix ${errorCount} ${errorCount === 1 ? "problem" : "problems"} to continue`}>
                    <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
                      {(Object.keys(errors) as (keyof ProjectDraft)[]).map((field) => (
                        <li key={field}>
                          <a href={`#field-${field}`} onClick={(e) => {
                            e.preventDefault();
                            document.getElementById(`field-${field}`)?.focus();
                          }}>
                            {errors[field]}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </Alert>
                </div>
              ) : null}

              <TextField
                id="field-name"
                label="Project name"
                hint="Shown across the workspace. 3 to 60 characters."
                value={draft.name}
                error={show("name")}
                required
                maxLength={80}
                autoComplete="off"
                onChange={(e) => update("name", e.target.value)}
              />
              <TextField
                id="field-slug"
                label="Identifier"
                hint="Lowercase letters, numbers and hyphens. Used in links and by the CLI."
                mono
                value={draft.slug}
                error={show("slug")}
                required
                autoComplete="off"
                onChange={(e) => {
                  setSlugTouched(true);
                  update("slug", e.target.value);
                }}
              />
              <TextAreaField
                id="field-description"
                label="Description (optional)"
                hint={`${draft.description.length} of 200 characters.`}
                value={draft.description}
                error={show("description")}
                onChange={(e) => update("description", e.target.value)}
              />
              <SelectField
                id="field-visibility"
                label="Visibility"
                hint="Private projects are visible only to the people you add."
                value={draft.visibility}
                onChange={(e) => update("visibility", e.target.value as ProjectDraft["visibility"])}
              >
                <option value="private">Private: only people you add</option>
                <option value="organization">Organization: every member can see it</option>
              </SelectField>
            </div>
          </PanelBody>
          <div className="form-actions">
            <Button
              variant="ghost"
              onClick={() => (dirty ? setConfirmLeave(true) : leave())}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" pending={pending}>
              {pending ? "Creating…" : "Create project"}
            </Button>
          </div>
        </Panel>
      </form>

      <Dialog
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        titleId="leave-title"
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmLeave(false)}>
              Keep editing
            </Button>
            <Button variant="danger" onClick={leave}>
              Discard changes
            </Button>
          </>
        }
      >
        <h2 id="leave-title" className="af-panel-title">
          Discard this project?
        </h2>
        <p className="af-panel-description">You have unsaved details. Leaving now throws them away.</p>
      </Dialog>
    </>
  );
}
