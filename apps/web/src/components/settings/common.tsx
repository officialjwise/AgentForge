"use client";

import { ArrowLeft, Building2, Check, Copy, Lock, UserRound } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import { Alert, Button, Switch } from "@agentforge/ui/react";
import { useStepUp } from "@/components/workspace/StepUpDialog";
import { settingRegistry } from "@/data/preview";
import type { Persistence, SettingDef, SettingSection } from "@/fixtures/settings";
import type { SettingValue } from "@/lib/settings";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext, type OrgContext } from "@/preview/context";
import { withSettings } from "@/preview/settings-nav";
import { usePreviewState, useStore } from "@/preview/store";
import { useSettingsNav, useUnsavedChanges } from "./settings-context";

/* Navigation inside the dialog ------------------------------------------------------------- */

/** A link to another place in the Settings dialog. A real URL, so it also works in a new tab. */
export function SettingsLink({
  to,
  target,
  children,
  ...rest
}: { to: string; target?: string; children: ReactNode } & Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href" | "target" | "onClick"
>) {
  const pathname = usePathname();
  const search = useSearchParams();
  const nav = useSettingsNav();
  return (
    <a
      {...rest}
      href={withSettings(pathname, search.toString(), to)}
      data-settings-link=""
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        nav.open(to, target ?? null);
      }}
    >
      {children}
    </a>
  );
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <SettingsLink to={to} className="sd-back-link">
      <ArrowLeft size={14} aria-hidden="true" /> {children}
    </SettingsLink>
  );
}

/* Layout ------------------------------------------------------------------------------------- */

/** One titled group of rows inside a settings section. Its id is the anchor search jumps to. */
export function SettingsGroup({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className="sd-group"
      aria-labelledby={`section-${id}-title`}
      id={`section-${id}`}
      tabIndex={-1}
    >
      <div className="sd-group-head">
        <div className="min-w-0">
          <h4 id={`section-${id}-title`} className="sd-group-title">
            {title}
          </h4>
          {description ? <p className="sd-group-description">{description}</p> : null}
        </div>
        {actions ? <div className="sd-group-actions">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** States who a change affects. Shown wherever a change reaches other people. */
export function ScopeLine({ scope }: { scope: "personal" | "organization" }) {
  const ctx = useOrgContext();
  if (scope === "personal") {
    return (
      <p className="sd-scope">
        <UserRound size={14} aria-hidden="true" /> Only you. These choices follow your account in
        every organization.
      </p>
    );
  }
  return (
    <p className="sd-scope" data-scope="organization">
      <Building2 size={14} aria-hidden="true" /> Applies to everyone in{" "}
      <strong className="font-medium">{ctx.org?.name}</strong> · you are {ROLE_LABELS[ctx.role]}
    </p>
  );
}

/** A flat settings row: label and explanation on the left, the control on the right. */
export function Row({
  id,
  label,
  labelFor,
  hint,
  status,
  details,
  error,
  children,
}: {
  id?: string;
  label: ReactNode;
  labelFor?: string;
  hint?: ReactNode;
  status?: ReactNode;
  details?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="sd-row" id={id}>
      <div className="sd-row-text">
        {labelFor ? (
          <label htmlFor={labelFor} className="sd-row-label">
            {label}
          </label>
        ) : (
          <span className="sd-row-label">{label}</span>
        )}
        {hint ? <p className="sd-row-hint">{hint}</p> : null}
        {status ? <p className="sd-row-status">{status}</p> : null}
        {error ? (
          <p className="af-error" role="alert">
            {error}
          </p>
        ) : null}
        {details}
      </div>
      <div className="sd-row-control">{children}</div>
    </div>
  );
}

const PERSISTENCE: Record<Persistence, string> = {
  device: "This browser only (localStorage)",
  account: "Your account (simulated in this tab)",
  organization: "Organization settings (simulated in this tab)",
  platform: "AgentForge platform",
};

/** Raw key, source, revision and a Copy key action, collapsed by default. */
export function KeyDetails({
  def,
  source,
  revision,
}: {
  def: SettingDef;
  source: string;
  revision?: number;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <details className="sd-details">
      <summary>Setting details</summary>
      <dl>
        <div>
          <dt>Key</dt>
          <dd className="af-mono">{def.key}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>{source}</dd>
        </div>
        <div>
          <dt>Stored in</dt>
          <dd>
            {Object.values(def.persistence)
              .map((p) => PERSISTENCE[p])
              .join("; ")}
          </dd>
        </div>
        {revision !== undefined ? (
          <div>
            <dt>Revision</dt>
            <dd className="tabular">{revision}</dd>
          </div>
        ) : null}
        <div>
          <dt>Default</dt>
          <dd>{displayValue(def, def.default)}</dd>
        </div>
      </dl>
      <button
        type="button"
        className="af-btn"
        data-variant="ghost"
        data-size="sm"
        onClick={() => {
          void navigator.clipboard?.writeText(def.key).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{" "}
        {copied ? "Copied" : "Copy key"}
        <span className="af-sr-only"> {def.key}</span>
      </button>
      <span className="af-sr-only" role="status">
        {copied ? `Copied ${def.key}` : ""}
      </span>
    </details>
  );
}

/* Values ------------------------------------------------------------------------------------- */

/** The effective organization value of a setting and where it comes from. Unset (null) inherits. */
export function orgEffective(def: SettingDef, orgValue: SettingValue | null | undefined) {
  const platform = def.layers.platform;
  if (platform?.locked)
    return { value: platform.value, source: "platform" as const, locked: true, set: false };
  if (orgValue !== null && orgValue !== undefined)
    return { value: orgValue, source: "organization" as const, locked: false, set: true };
  if (platform)
    return { value: platform.value, source: "platform" as const, locked: false, set: false };
  return { value: def.default, source: "default" as const, locked: false, set: false };
}

export function displayValue(def: SettingDef, value: SettingValue): string {
  if (def.type === "boolean") return value ? "On" : "Off";
  if (def.type === "enum") return def.labels?.[String(value)] ?? String(value);
  if (value === 0 && def.zeroMeans) return `0 (${def.zeroMeans.replace(/^0 /, "")})`;
  return `${value}${def.unit ? ` ${def.unit}` : ""}`;
}

function entitled(ctx: OrgContext, def: SettingDef): boolean {
  return !def.entitlement || def.entitlement.plans.includes(ctx.org?.planId ?? "");
}

const EFFECT: Record<SettingDef["effect"], string> = {
  immediately: "Takes effect immediately.",
  "next-session": "Takes effect at each member's next sign-in.",
  "next-run": "Takes effect for the next task run.",
};

/** A typed control for a registry definition. */
export function SettingControl({
  def,
  id,
  value,
  disabled,
  describedBy,
  invalid,
  onChange,
}: {
  def: SettingDef;
  id: string;
  value: SettingValue;
  disabled: boolean;
  describedBy?: string;
  invalid?: boolean;
  onChange: (v: SettingValue) => void;
}) {
  if (def.type === "boolean")
    return (
      <Switch
        id={id}
        checked={Boolean(value)}
        label={def.label}
        describedBy={describedBy}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v)}
      />
    );
  if (def.type === "enum" || def.allowed) {
    return (
      <select
        id={id}
        className="af-select sd-select"
        value={String(value)}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(def.type === "integer" ? Number(e.target.value) : e.target.value)}
      >
        {(def.allowed ?? []).map((v) => (
          <option key={String(v)} value={String(v)}>
            {def.labels?.[String(v)] ?? `${v}${def.unit ? ` ${def.unit}` : ""}`}
          </option>
        ))}
      </select>
    );
  }
  return (
    <span className="sd-number">
      <input
        id={id}
        className="af-input"
        type="number"
        inputMode="numeric"
        min={def.bounds?.min}
        max={def.bounds?.max}
        step={1}
        value={Number.isNaN(Number(value)) ? "" : String(value)}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
      />
      {def.unit ? <span className="sd-unit">{def.unit}</span> : null}
    </span>
  );
}

/* Organization settings form ----------------------------------------------------------------- */

export interface OrgFormGroup {
  id: string;
  title: string;
  description?: string;
  section: SettingSection;
}

/**
 * Organization-layer settings: one form, one Save, for every group shown. Edits stay a draft until
 * saved; the dialog asks before they are lost. Each write goes through the same rules the server
 * will apply, and the revision guards against another administrator's save.
 */
export function OrgSettingsForm({
  label,
  groups,
  children,
}: {
  label: string;
  groups: readonly OrgFormGroup[];
  children?: ReactNode;
}) {
  const ctx = useOrgContext();
  const store = useStore();
  const org = ctx.org!;
  const values = ctx.data.orgSettings[org.id] ?? {};
  const liveRevision = ctx.data.orgSettingsRevision[org.id] ?? 0;
  const defs = settingRegistry.filter((d) => groups.some((g) => g.section === d.section));
  const [openedAt, setOpenedAt] = useState(liveRevision);
  const [draft, setDraft] = useState<Record<string, SettingValue | null>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const dirty = Object.keys(draft).length > 0;
  const anyWritable = defs.some((d) => (d.writers.organization ?? []).includes(ctx.role));

  function change(key: string, value: SettingValue | null) {
    setSaved(null);
    setErrors((e) => {
      const next = { ...e };
      delete next[key];
      return next;
    });
    setDraft((d) => {
      const current = values[key] ?? null;
      const next = { ...d };
      if (value === current) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  function save(): boolean {
    const nextErrors: Record<string, string> = {};
    let rev = openedAt;
    let ok = 0;
    let stale = false;
    for (const [key, value] of Object.entries(draft)) {
      const def = defs.find((d) => d.key === key)!;
      if (def.type === "integer" && typeof value === "number" && Number.isNaN(value)) {
        nextErrors[key] = "Enter a whole number.";
        continue;
      }
      const res = store.writeOrgSetting(org.id, key, value, ctx.role, rev);
      if (res.ok) {
        rev += 1;
        ok += 1;
      } else if (res.code === "stale_revision") {
        setConflict(res.message);
        stale = true;
        break;
      } else nextErrors[key] = res.message;
    }
    setErrors(nextErrors);
    setOpenedAt(rev);
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => nextErrors[k] || stale)));
    if (ok && Object.keys(nextErrors).length === 0 && !stale)
      setSaved(`${ok} ${ok === 1 ? "change" : "changes"} saved. Revision ${rev}.`);
    const first = Object.keys(nextErrors)[0];
    if (first) queueMicrotask(() => document.getElementById(`setting-${first}`)?.focus());
    return Object.keys(nextErrors).length === 0 && !stale;
  }

  function discard() {
    setDraft({});
    setErrors({});
  }

  // Security settings need a second factor from the last 15 minutes (`setting.write.security`,
  // `mfa_fresh_15m`): state S1 comes before the save, and nothing is written until it is done.
  const stepUp = useStepUp("mfa", "Changing the security policy");
  function submit(): boolean {
    const security = Object.keys(draft).some(
      (k) => defs.find((d) => d.key === k)?.section === "security",
    );
    if (security && !store.secondFactorFresh()) {
      stepUp.guard(() => save());
      return false;
    }
    return save();
  }

  useUnsavedChanges(dirty, { label, save: submit, discard });

  return (
    <>
      {stepUp.dialog}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        noValidate
        className="sd-form"
      >
        {conflict ? (
          <Alert
            tone="warning"
            title="Someone else saved first"
            actions={
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setDraft({});
                  setErrors({});
                  setConflict(null);
                  setOpenedAt(liveRevision);
                }}
              >
                Load the latest and discard mine
              </Button>
            }
          >
            {conflict} Your unsaved values stay on screen so you can compare.
          </Alert>
        ) : null}
        {groups.map((g) => (
          <SettingsGroup key={g.id} id={g.id} title={g.title} description={g.description}>
            {defs
              .filter((d) => d.section === g.section)
              .map((def) => (
                <OrgSettingRow
                  key={def.key}
                  def={def}
                  revision={openedAt}
                  orgValue={values[def.key] ?? null}
                  draftValue={def.key in draft ? draft[def.key]! : undefined}
                  error={errors[def.key]}
                  onChange={(v) => change(def.key, v)}
                />
              ))}
          </SettingsGroup>
        ))}
        {children}
        {anyWritable ? (
          <div className="sd-savebar" data-dirty={dirty || undefined}>
            <span className="sd-savebar-status" role="status" aria-live="polite">
              {saved ? (
                <span className="tone-success">
                  <Check size={14} aria-hidden="true" /> {saved}
                </span>
              ) : dirty ? (
                `${Object.keys(draft).length} unsaved ${Object.keys(draft).length === 1 ? "change" : "changes"}`
              ) : (
                "No unsaved changes"
              )}
            </span>
            <span className="sim-tag">Simulated save</span>
            {dirty ? (
              // Preview only: the Settings dialog is modal, so the conflict case is triggered from here.
              <button
                type="button"
                className="sd-text-button"
                onClick={() => store.simulateConcurrentEdit(org.id)}
              >
                Simulate another admin&apos;s save
              </button>
            ) : null}
            <Button variant="ghost" disabled={!dirty} onClick={discard}>
              Discard
            </Button>
            <Button type="submit" variant="primary" disabled={!dirty}>
              Save changes
            </Button>
          </div>
        ) : (
          <p className="sd-readonly">
            Read-only for {ROLE_LABELS[ctx.role]}. Owners and admins change these settings.
          </p>
        )}
      </form>
    </>
  );
}

function OrgSettingRow({
  def,
  orgValue,
  draftValue,
  error,
  revision,
  onChange,
}: {
  def: SettingDef;
  orgValue: SettingValue | null;
  draftValue: SettingValue | null | undefined;
  error?: string;
  revision: number;
  onChange: (v: SettingValue | null) => void;
}) {
  const ctx = useOrgContext();
  const eff = orgEffective(def, orgValue);
  const isEntitled = entitled(ctx, def);
  const writers = def.writers.organization ?? [];
  const writable = writers.includes(ctx.role) && !eff.locked && isEntitled;
  const pendingReset = draftValue === null;
  const shown =
    draftValue !== undefined ? (draftValue ?? orgEffective(def, null).value) : eff.value;
  const id = `setting-${def.key}`;
  const hintId = `${id}-hint`;
  const inheritFrom = def.layers.platform ? "the AgentForge platform" : "the AgentForge default";

  let status: ReactNode;
  if (eff.locked) {
    status = (
      <>
        <Lock size={12} aria-hidden="true" /> Locked by AgentForge for every organization:{" "}
        {displayValue(def, eff.value)}.
      </>
    );
  } else if (!isEntitled) {
    status = <>Not in your plan. {def.entitlement!.reason}</>;
  } else if (pendingReset) {
    status = (
      <>
        Will inherit {displayValue(def, orgEffective(def, null).value)} from {inheritFrom} when
        saved.
      </>
    );
  } else if (eff.set) {
    status = (
      <>
        Set for {ctx.org?.name}. Without it: {displayValue(def, orgEffective(def, null).value)} from{" "}
        {inheritFrom}.
      </>
    );
  } else {
    status = <>Inherited from {inheritFrom}.</>;
  }
  const hint = [
    def.description,
    def.bounds ? `${def.bounds.min} to ${def.bounds.max}${def.unit ? ` ${def.unit}` : ""}.` : null,
    def.zeroMeans ? `${def.zeroMeans}.` : null,
    def.restriction?.scope === "platform" ? def.restriction.reason : null,
    EFFECT[def.effect],
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="sd-row" data-dirty={draftValue !== undefined || undefined}>
      <div className="sd-row-text">
        <label htmlFor={id} className="sd-row-label">
          {def.label}
          {draftValue !== undefined ? <span className="sd-unsaved">Unsaved</span> : null}
        </label>
        <p id={hintId} className="sd-row-hint">
          {hint}
        </p>
        <p className="sd-row-status" data-locked={eff.locked || undefined}>
          {status}
          {!writable && isEntitled && !eff.locked
            ? ` Changed by ${writers.length ? writers.map((r) => ROLE_LABELS[r]).join(" or ") : "nobody here"}.`
            : null}
        </p>
        {error ? (
          <p className="af-error" id={`${id}-error`} role="alert">
            {error}
          </p>
        ) : null}
        <KeyDetails
          def={def}
          source={
            eff.locked
              ? "Platform (locked)"
              : eff.source === "organization"
                ? `Organization: ${ctx.org?.name}`
                : eff.source === "platform"
                  ? "Platform"
                  : "Built-in default"
          }
          revision={revision}
        />
      </div>
      <div className="sd-row-control">
        <SettingControl
          def={def}
          id={id}
          value={shown}
          disabled={!writable}
          describedBy={hintId}
          invalid={!!error}
          onChange={(v) => onChange(v)}
        />
        {writable && eff.set && !pendingReset ? (
          <button type="button" className="sd-text-button" onClick={() => onChange(null)}>
            Use inherited value<span className="af-sr-only"> for {def.label}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/* Personal (account) settings ---------------------------------------------------------------- */

/** A personal setting that saves on change (simulated for your account in this tab). */
export function PersonalSettingRow({
  def,
  inherited,
  inheritedFrom,
  allowed,
}: {
  def: SettingDef;
  inherited?: SettingValue;
  inheritedFrom?: string;
  allowed?: readonly SettingValue[];
}) {
  const ctx = useOrgContext();
  const store = useStore();
  const { ui } = usePreviewState();
  const own = ui.userSettings[def.key];
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const fallback = inherited ?? def.default;
  const value = own ?? fallback;
  const id = `pref-${def.key}`;
  const shownDef = allowed ? { ...def, allowed } : def;
  return (
    <Row
      id={`row-${id}`}
      label={def.label}
      labelFor={id}
      hint={def.description}
      status={
        <>
          {own !== undefined ? (
            <>
              Your choice. Without it: {displayValue(def, fallback)}
              {inheritedFrom ? ` from ${inheritedFrom}` : ""}.
            </>
          ) : (
            <>Inherited{inheritedFrom ? ` from ${inheritedFrom}` : " default"}.</>
          )}
          {saved ? <span className="tone-success"> Saved.</span> : null}
        </>
      }
      error={error ?? undefined}
      details={
        <KeyDetails
          def={def}
          source={
            own !== undefined
              ? "Your account"
              : inheritedFrom
                ? `Inherited: ${inheritedFrom}`
                : "Built-in default"
          }
        />
      }
    >
      <SettingControl
        def={shownDef}
        id={id}
        value={value}
        disabled={false}
        onChange={(v) => {
          const res = store.writeUserSetting(def.key, v, ctx.role);
          setError(res.ok ? null : res.message);
          setSaved(res.ok);
        }}
      />
      {own !== undefined ? (
        <button
          type="button"
          className="sd-text-button"
          onClick={() => {
            store.writeUserSetting(def.key, null, ctx.role);
            setSaved(true);
          }}
        >
          Use inherited value<span className="af-sr-only"> for {def.label}</span>
        </button>
      ) : null}
    </Row>
  );
}
