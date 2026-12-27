"use client";

import { Check, Copy, Lock } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Button } from "@agentforge/ui/react";
import { apiClient } from "@/api/client";
import { changeSetting, listSettings, type Setting, type SettingValue } from "@/api/settings";
import { Time } from "@/components/Time";
import { SettingsGroup } from "@/components/settings/layout";
import { useUnsavedChanges } from "@/components/settings/settings-context";
import {
  SETTING_EFFECTS,
  SETTING_GROUPS,
  settingLabel,
  settingRangeText,
  settingValueError,
  settingValueText,
} from "@/lib/live-settings";
import type { Problem } from "@/lib/problems";
import { ORG_ROLE_LABELS } from "@/lib/roles";
import { useLiveOrganization } from "./organization";
import { OrganizationScopeLine } from "./people";
import { Loading, LiveProblem, useNow, useRead } from "./shared";

/**
 * Settings → General in the live app: the organization's settings as the server sends them, in the
 * approved panel's groups (Organization defaults, Security policy). One form, one Save; each change
 * goes to the server against the revision it was read at. What may be changed is the item's
 * `can_write` and `override`, never a role name.
 */
export function LiveGeneralPanel() {
  const org = useLiveOrganization();
  const [loaded, reload] = useRead(() => listSettings(apiClient(), org.id));
  return (
    <>
      <OrganizationScopeLine />
      {loaded.state === "loading" ? (
        <Loading what="settings" />
      ) : loaded.state === "failed" ? (
        <LiveProblem problem={loaded.problem} retryAfter={loaded.retryAfter} onRetry={reload} />
      ) : (
        <SettingsForm settings={loaded.data} onReload={reload} />
      )}
    </>
  );
}

/** A draft: the value to send, or null to go back to the platform's value. */
type Draft = Record<string, SettingValue | null>;

const EXCEEDS =
  "This is looser than the platform allows. An organization can only make it stricter.";

function writable(setting: Setting): boolean {
  return setting.can_write && setting.override !== "locked";
}

function settingId(key: string): string {
  return `setting-${key}`;
}

function SettingsForm({ settings, onReload }: { settings: Setting[]; onReload: () => void }) {
  const org = useLiveOrganization();
  const [items, setItems] = useState(settings);
  const [draft, setDraft] = useState<Draft>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = Object.keys(draft).length;
  const dirty = count > 0;
  const anyWritable = items.some(writable);

  const change = (setting: Setting, value: SettingValue | null) => {
    setSaved(null);
    setErrors((e) => {
      const next = { ...e };
      delete next[setting.key];
      return next;
    });
    setDraft((d) => {
      const next = { ...d };
      const unchanged = value === null ? setting.source === "default" : value === setting.value;
      if (unchanged) delete next[setting.key];
      else next[setting.key] = value;
      return next;
    });
  };

  const discard = () => {
    setDraft({});
    setErrors({});
    setProblem(null);
  };

  const save = async (): Promise<boolean> => {
    if (busy) return false;
    const found: Record<string, string> = {};
    const toSend: [Setting, SettingValue | null][] = [];
    for (const setting of items) {
      if (!(setting.key in draft)) continue;
      const value = draft[setting.key] ?? null;
      const error = value === null ? null : settingValueError(setting, value);
      if (error) found[setting.key] = error;
      else toSend.push([setting, value]);
    }
    setBusy(true);
    setProblem(null);
    setSaved(null);
    const client = apiClient();
    const sent: Setting[] = [];
    let stopped = false;
    for (const [setting, value] of toSend) {
      const result = await changeSetting(client, org.id, setting, value);
      if (result.ok) {
        sent.push(result.data);
        continue;
      }
      const p = result.problem;
      if (p.status === 412) {
        setConflict(true);
        stopped = true;
        break;
      }
      if (p.code === "policy.denied" && p.reason === "exceeds_restriction") {
        found[setting.key] = EXCEEDS;
        continue;
      }
      if (p.code === "request.validation_failed") {
        found[setting.key] = "The server didn’t accept this value. Check the limits above.";
        continue;
      }
      setProblem(p);
      stopped = true;
      break;
    }
    setBusy(false);
    if (sent.length) {
      setItems((list) => list.map((s) => sent.find((n) => n.key === s.key) ?? s));
      setDraft((d) => {
        const next = { ...d };
        for (const s of sent) delete next[s.key];
        return next;
      });
    }
    setErrors(found);
    const ok = !stopped && Object.keys(found).length === 0;
    if (ok && sent.length) {
      setSaved(`${sent.length} ${sent.length === 1 ? "change" : "changes"} saved.`);
    }
    const first = Object.keys(found)[0];
    if (first) queueMicrotask(() => document.getElementById(settingId(first))?.focus());
    return ok;
  };

  useUnsavedChanges(dirty, { label: "General", save, discard });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save();
  };

  const known = new Set(SETTING_GROUPS.map((g) => g.group));
  const others = items.filter((s) => !known.has(s.group));

  return (
    <form onSubmit={onSubmit} noValidate className="sd-form">
      {conflict ? (
        <Alert
          tone="warning"
          title="Someone else saved first"
          actions={
            <Button size="sm" variant="secondary" onClick={onReload}>
              Load the latest and discard mine
            </Button>
          }
        >
          A setting changed after this page was opened. Your unsaved values stay on screen so you
          can compare.
        </Alert>
      ) : null}
      {problem ? <LiveProblem problem={problem} /> : null}
      {SETTING_GROUPS.map((g) => {
        const rows = items.filter((s) => s.group === g.group);
        if (!rows.length) return null;
        return (
          <SettingsGroup key={g.id} id={g.id} title={g.title} description={g.description}>
            {rows.map((s) => (
              <SettingRow
                key={s.key}
                setting={s}
                draft={s.key in draft ? draft[s.key] : undefined}
                error={errors[s.key]}
                onChange={(v) => change(s, v)}
              />
            ))}
          </SettingsGroup>
        );
      })}
      {others.length ? (
        <SettingsGroup id="other-settings" title="Other settings">
          {others.map((s) => (
            <SettingRow
              key={s.key}
              setting={s}
              draft={s.key in draft ? draft[s.key] : undefined}
              error={errors[s.key]}
              onChange={(v) => change(s, v)}
            />
          ))}
        </SettingsGroup>
      ) : null}
      {!items.length ? (
        <p className="sd-empty" role="status">
          This organization has no settings yet.
        </p>
      ) : anyWritable ? (
        <div className="sd-savebar" data-dirty={dirty || undefined}>
          <span className="sd-savebar-status" role="status" aria-live="polite">
            {busy ? (
              "Saving…"
            ) : saved ? (
              <span className="tone-success">
                <Check size={14} aria-hidden="true" /> {saved}
              </span>
            ) : dirty ? (
              `${count} unsaved ${count === 1 ? "change" : "changes"}`
            ) : (
              "No unsaved changes"
            )}
          </span>
          <Button variant="ghost" disabled={!dirty || busy} onClick={discard}>
            Discard
          </Button>
          <Button type="submit" variant="primary" disabled={!dirty || busy}>
            Save changes
          </Button>
        </div>
      ) : (
        <p className="sd-readonly">
          Read-only for {ORG_ROLE_LABELS[org.role]}. Your role can’t change these settings.
        </p>
      )}
    </form>
  );
}

function SettingRow({
  setting,
  draft,
  error,
  onChange,
}: {
  setting: Setting;
  draft: SettingValue | null | undefined;
  error?: string;
  onChange: (value: SettingValue | null) => void;
}) {
  const org = useLiveOrganization();
  const label = settingLabel(setting);
  const id = settingId(setting.key);
  const hintId = `${id}-hint`;
  const canChange = writable(setting);
  const locked = setting.override === "locked";
  const pendingReset = draft === null;
  const shown = draft === undefined ? setting.value : (draft ?? setting.default_value);
  const platform = settingValueText(setting, setting.default_value);
  const hint = [
    setting.description,
    settingRangeText(setting),
    setting.override === "restrict_only" ? "An organization can only make it stricter." : null,
    SETTING_EFFECTS[setting.effect] ?? null,
  ]
    .filter(Boolean)
    .join(" ");
  const status = locked ? (
    <>
      <Lock size={12} aria-hidden="true" /> Locked by AgentForge for every organization:{" "}
      {settingValueText(setting, setting.value)}.
    </>
  ) : pendingReset ? (
    <>Will go back to {platform}, the AgentForge platform’s value, when saved.</>
  ) : setting.source === "organization" ? (
    <>
      Set for {org.name}. Without it: {platform} from the AgentForge platform.
    </>
  ) : (
    <>Inherited from the AgentForge platform.</>
  );
  return (
    <div className="sd-row" data-dirty={draft !== undefined || undefined}>
      <div className="sd-row-text">
        <label htmlFor={id} className="sd-row-label">
          {label}
          {draft !== undefined ? <span className="sd-unsaved">Unsaved</span> : null}
        </label>
        <p id={hintId} className="sd-row-hint">
          {hint}
        </p>
        <p className="sd-row-status" data-locked={locked || undefined}>
          {status}
          {!canChange && !locked ? " Your role can’t change it." : null}
        </p>
        {error ? (
          <p className="af-error" id={`${id}-error`} role="alert">
            {error}
          </p>
        ) : null}
        <SettingDetails setting={setting} />
      </div>
      <div className="sd-row-control">
        <SettingControl
          setting={setting}
          id={id}
          value={shown}
          disabled={!canChange}
          describedBy={error ? `${hintId} ${id}-error` : hintId}
          invalid={!!error}
          onChange={onChange}
        />
        {canChange && setting.source === "organization" && !pendingReset ? (
          <button type="button" className="sd-text-button" onClick={() => onChange(null)}>
            Use inherited value<span className="af-sr-only"> for {label}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

function SettingControl({
  setting,
  id,
  value,
  disabled,
  describedBy,
  invalid,
  onChange,
}: {
  setting: Setting;
  id: string;
  value: SettingValue;
  disabled: boolean;
  describedBy: string;
  invalid: boolean;
  onChange: (value: SettingValue) => void;
}) {
  if (setting.type === "enum") {
    const options = setting.allowed_values ?? [];
    return (
      <select
        id={id}
        className="af-select sd-select"
        value={String(value)}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((v) => (
          <option key={v} value={v}>
            {settingValueText(setting, v)}
          </option>
        ))}
      </select>
    );
  }
  const number = typeof value === "number" ? value : Number(value);
  return (
    <span className="sd-number">
      <input
        id={id}
        className="af-input"
        type="number"
        inputMode="numeric"
        min={setting.min ?? undefined}
        max={setting.max ?? undefined}
        step={1}
        value={Number.isNaN(number) ? "" : String(number)}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
      />
      {setting.units ? <span className="sd-unit">{setting.units}</span> : null}
    </span>
  );
}

/** The key, where the value comes from, its revision and default, and its last change. */
function SettingDetails({ setting }: { setting: Setting }) {
  const org = useLiveOrganization();
  const now = useNow();
  const [copied, setCopied] = useState(false);
  return (
    <details className="sd-details">
      <summary>Setting details</summary>
      <dl>
        <div>
          <dt>Key</dt>
          <dd className="af-mono">{setting.key}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>
            {setting.source === "organization"
              ? `Organization: ${org.name}`
              : "AgentForge platform"}
          </dd>
        </div>
        <div>
          <dt>Revision</dt>
          <dd className="tabular">{setting.revision}</dd>
        </div>
        <div>
          <dt>Default</dt>
          <dd>{settingValueText(setting, setting.default_value)}</dd>
        </div>
        {setting.updated_at ? (
          <div>
            <dt>Last changed</dt>
            <dd>
              <Time iso={setting.updated_at} now={now} />
              {setting.updated_by?.name ? ` by ${setting.updated_by.name}` : null}
            </dd>
          </div>
        ) : null}
      </dl>
      <button
        type="button"
        className="af-btn"
        data-variant="ghost"
        data-size="sm"
        onClick={() => {
          void navigator.clipboard?.writeText(setting.key).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{" "}
        {copied ? "Copied" : "Copy key"}
        <span className="af-sr-only"> {setting.key}</span>
      </button>
      <span className="af-sr-only" role="status">
        {copied ? `Copied ${setting.key}` : ""}
      </span>
    </details>
  );
}
