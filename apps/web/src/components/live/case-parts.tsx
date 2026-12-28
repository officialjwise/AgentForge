"use client";

import { useState, type ReactNode } from "react";
import { Alert, Button, SelectField, TextAreaField, TextField } from "@agentforge/ui/react";
import { signInHref } from "@/api/auth";
import { newIdempotencyKey, type ApiResult } from "@/api/client";
import { ProblemNotice } from "@/components/ProblemNotice";
import { useSettingsNav } from "@/components/settings/settings-context";
import {
  CASE_SOURCES_MAX,
  sourceIds,
  type CasePurpose,
  type ScopeDraft,
  type ScopeErrors,
} from "@/lib/case-scope";
import { CASE_PURPOSES, CASE_REASON_MAX } from "@/lib/live-cases";
import { allows } from "@/lib/live-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import { useLiveOrganization } from "./settings/organization";
import { useLiveSession, useNow, useReturnHere } from "./settings/shared";

/** What the pages and dialogs that change a case share. */

/**
 * One request as it was sent. The same request again keeps its `Idempotency-Key`, for example after
 * a step-up; a different one gets a new key.
 */
export function useSend<T>(onDone: (data: T) => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);
  const send = async (body: string, request: (key: string) => Promise<ApiResult<T>>) => {
    if (busy) return;
    const key = attempt?.body === body ? attempt.key : newIdempotencyKey();
    setAttempt({ body, key });
    setBusy(true);
    setProblem(null);
    const result = await request(key);
    setBusy(false);
    if (result.ok) onDone(result.data);
    else setProblem(result.problem);
  };
  return { busy, problem, send };
}

export function ReasonField({
  id,
  hint,
  value,
  error,
  onChange,
}: {
  id: string;
  hint: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <TextAreaField
      id={id}
      label="Reason"
      hint={hint}
      rows={3}
      maxLength={CASE_REASON_MAX}
      value={value}
      error={error}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** The plan counts open cases. `onLeave` runs before Settings opens, to close a dialog. */
export function PlanFull({ problem, onLeave }: { problem: Problem; onLeave?: () => void }) {
  const m = useLiveOrganization();
  const settings = useSettingsNav();
  return (
    <ProblemNotice
      view={{
        ...describeProblem(problem),
        title: "Your plan has no room for another case",
        message: "Close another case, or ask an owner or billing admin about the plan.",
      }}
      actions={
        allows(m, "entitlement.read") ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              onLeave?.();
              settings.open("usage");
            }}
          >
            See plan limits
          </Button>
        ) : undefined
      }
    />
  );
}

/** How long the server accepts a second factor for changes to a case. It may ask sooner. */
const FRESH_MS = 15 * 60_000;

/**
 * Said before anything is typed: confirming leaves the page, and with it what was typed. Nothing is
 * shown while the last confirmation is recent.
 */
export function ConfirmFirst({ children }: { children: ReactNode }) {
  const { second_factor_at: at } = useLiveSession();
  const now = useNow();
  const here = useReturnHere();
  if (at && Date.parse(now) - Date.parse(at) < FRESH_MS) return null;
  return (
    <Alert
      tone="info"
      title="Confirm it’s you first"
      actions={
        <a
          className="af-btn"
          data-variant="secondary"
          data-size="sm"
          href={signInHref({ returnTo: here, acr: "mfa" })}
        >
          Confirm with a second factor
        </a>
      }
    >
      {children}
    </Alert>
  );
}

/** The fields of a scope, for a new case and for changing one. `startHint` says what no start means. */
export function ScopeFields({
  draft,
  errors,
  startHint,
  onDraft,
}: {
  draft: ScopeDraft;
  errors: ScopeErrors;
  startHint: string;
  onDraft: (change: Partial<ScopeDraft>) => void;
}) {
  const count = sourceIds(draft.sources).length;
  return (
    <>
      <SelectField
        id="case-purpose"
        label="Purpose"
        hint="Part of every request for this case’s evidence, and kept on record with it."
        value={draft.purpose}
        error={errors.purpose}
        required
        onChange={(e) => onDraft({ purpose: e.target.value as CasePurpose | "" })}
      >
        <option value="">Choose a purpose</option>
        {(Object.keys(CASE_PURPOSES) as CasePurpose[]).map((p) => (
          <option key={p} value={p}>
            {CASE_PURPOSES[p]}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        id="case-sources"
        label="Evidence sources"
        className="af-mono"
        hint={`The identifier of each source, one per line. ${count} of at most ${CASE_SOURCES_MAX}. Choosing them from a list isn’t available yet.`}
        rows={4}
        spellCheck={false}
        autoCapitalize="none"
        value={draft.sources}
        error={errors.sources}
        required
        onChange={(e) => onDraft({ sources: e.target.value })}
      />
      <TextField
        id="case-from"
        label="Evidence received from (UTC, optional)"
        hint={startHint}
        type="datetime-local"
        value={draft.from}
        error={errors.from}
        onChange={(e) => onDraft({ from: e.target.value })}
      />
      <TextField
        id="case-until"
        label="Evidence received until (UTC, optional)"
        hint="Up to this moment, not including it. Leave it empty for no end."
        type="datetime-local"
        value={draft.until}
        error={errors.until}
        onChange={(e) => onDraft({ until: e.target.value })}
      />
    </>
  );
}
