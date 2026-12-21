"use client";

import { LockKeyhole, RotateCcw, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  Panel,
  PanelHeader,
  SegmentedControl,
  SelectField,
  Switch,
  TextField,
  buttonProps,
  type BadgeTone,
} from "@agentforge/ui/react";
import { ORG_SETTINGS_REVISION, registry } from "@/data/settings";
import type { SettingDef } from "@/fixtures/settings";
import {
  applyPrefs,
  resetPref,
  restoreAppearance,
  setPref,
  useOverrides,
  usePrefs,
  type Density,
  type PageSize,
  type PrefKey,
  type Prefs,
  type ThemePref,
} from "@/lib/prefs";
import { withPreview, type PreviewParams } from "@/lib/preview";
import {
  evaluateChange,
  resolveEffective,
  type ChangeResult,
  type SettingValue,
  type ValueSource,
} from "@/lib/settings";

const sourceLabel: Record<ValueSource, { text: string; tone: BadgeTone }> = {
  default: { text: "Built-in default", tone: "neutral" },
  platform: { text: "Set by platform", tone: "info" },
  organization: { text: "Inherited from organization", tone: "info" },
  user: { text: "Your override", tone: "accent" },
};

const effectLabel: Record<SettingDef["effect"], string> = {
  immediately: "Applies immediately",
  "next-session": "Applies at next sign-in",
  "next-run": "Applies to the next run",
};

function matches(def: SettingDef, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [def.key, def.label, def.description].some((text) => text.toLowerCase().includes(needle));
}

function RowMeta({ def, source, inherited }: { def: SettingDef; source: ValueSource; inherited?: string }) {
  const { text, tone } = sourceLabel[source];
  return (
    <div className="meta-line">
      <Badge tone={tone}>{text}</Badge>
      <span>{effectLabel[def.effect]}</span>
      {inherited ? <span>{inherited}</span> : null}
      <code className="af-mono subtle">{def.key}</code>
    </div>
  );
}

/* Personal preferences: real persisted values, with preview before saving ------------------- */

function PersonalPreferences({ query }: { query: string }) {
  const saved = usePrefs();
  const overrides = useOverrides();
  // Pending changes are kept relative to the saved values, never as a copy of them: the first render
  // happens before the stored values are read, so a copied draft would go stale after hydration.
  const [pending, setPending] = useState<Partial<Prefs>>({});
  const draft: Prefs = { ...saved, ...pending };
  const [rejection, setRejection] = useState<{ key: PrefKey; result: Extract<ChangeResult, { ok: false }> } | null>(null);
  const [savedAt, setSavedAt] = useState(false);

  const keys = (Object.keys(pending) as PrefKey[]).filter((key) => pending[key] !== saved[key]);
  const dirty = keys.length > 0;

  // Leaving the page without saving restores the saved appearance.
  useEffect(() => restoreAppearance, []);

  function change<K extends PrefKey>(key: K, value: Prefs[K]) {
    setPending((prev) => ({ ...prev, [key]: value }));
    setRejection(null);
    setSavedAt(false);
    applyPrefs({ ...draft, [key]: value }); // live preview of appearance, not saved yet
  }

  function discard() {
    setPending({});
    setRejection(null);
    applyPrefs(saved);
  }

  function save() {
    // Simulated server decision for every changed key. The first rejection blocks the whole save.
    for (const key of keys) {
      const def = registry.find((entry) => entry.key === key);
      if (!def) continue;
      const result = evaluateChange({
        def,
        role: "member",
        scope: "user",
        value: draft[key] as SettingValue,
        currentValue: saved[key] as SettingValue,
        expectedRevision: ORG_SETTINGS_REVISION,
        currentRevision: ORG_SETTINGS_REVISION,
      });
      if (!result.ok) {
        setRejection({ key, result });
        return;
      }
    }
    for (const key of keys) setPref(key, draft[key] as never);
    setPending({});
    setRejection(null);
    setSavedAt(true);
  }

  const personal = registry.filter((def) => def.permittedScopes.includes("user") && matches(def, query));

  // A render function, not a component: a component defined here would remount (and drop focus) on every change.
  function renderRow(def: SettingDef) {
    const key = def.key as PrefKey;
    const eff = resolveEffective(def, overrides[key] as SettingValue | undefined);
    const inheritedText = eff.overridden
      ? `Without your override: ${String(eff.inheritedValue)}${def.unit ? ` ${def.unit}` : ""}`
      : undefined;
    const error = rejection?.key === key ? rejection.result.message : undefined;
    return (
      <div className="setting-row" key={def.key}>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold" id={`h-${def.key}`}>
            {def.label}
          </h3>
          <p className="muted" style={{ margin: "0.25rem 0 0" }}>
            {def.description}
          </p>
          <RowMeta def={def} source={eff.source} inherited={inheritedText} />
          {error ? (
            <p className="af-error" style={{ marginTop: "0.5rem" }} role="alert">
              {error} <span className="subtle">(simulated server response)</span>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {key === "ui.theme" ? (
            <SegmentedControl<ThemePref>
              name="theme"
              legend="Theme"
              value={draft["ui.theme"]}
              options={[
                { value: "dark", label: "Dark" },
                { value: "light", label: "Light" },
                { value: "system", label: "System" },
              ]}
              onChange={(value) => change("ui.theme", value)}
            />
          ) : null}
          {key === "ui.density" ? (
            <SegmentedControl<Density>
              name="density"
              legend="Density"
              value={draft["ui.density"]}
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
              onChange={(value) => change("ui.density", value)}
            />
          ) : null}
          {key === "ui.sidebar.collapsed" ? (
            <Switch
              label={def.label}
              checked={draft["ui.sidebar.collapsed"]}
              onCheckedChange={(value) => change("ui.sidebar.collapsed", value)}
            />
          ) : null}
          {key === "tables.defaultPageSize" ? (
            <div style={{ width: "9rem" }}>
              <SelectField
                label="Rows per page"
                hideLabel
                value={String(draft["tables.defaultPageSize"])}
                error={error ? "Not allowed" : undefined}
                onChange={(event) => change("tables.defaultPageSize", Number(event.target.value) as PageSize)}
              >
                {(def.allowed ?? []).map((option) => (
                  <option key={String(option)} value={String(option)}>
                    {String(option)}
                  </option>
                ))}
              </SelectField>
            </div>
          ) : null}
          {eff.overridden ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Reset ${def.label} to inherited`}
              onClick={() => {
                resetPref(key);
                setPending((prev) => {
                  const next = { ...prev };
                  delete next[key];
                  return next;
                });
                setSavedAt(false);
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              Reset
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <Panel aria-labelledby="personal-heading">
      <PanelHeader
        id="personal-heading"
        title="Personal preferences"
        description="Only you see these. Appearance changes preview live; they are saved when you choose Save."
        actions={dirty ? <Badge tone="warning">Unsaved changes</Badge> : savedAt ? <Badge tone="success">Saved</Badge> : null}
      />
      {personal.length === 0 ? (
        <div style={{ padding: "var(--af-panel-padding)" }}>
          <p className="muted" style={{ margin: 0 }}>No personal preference matches your search.</p>
        </div>
      ) : (
        personal.map((def) => renderRow(def))
      )}
      <div className="form-actions" style={{ alignItems: "center" }}>
        <p className="subtle text-xs" style={{ marginRight: "auto" }} id="storage-note">
          Stored in this browser until the settings service exists. Not synced.
        </p>
        <Button variant="ghost" disabled={!dirty} onClick={discard}>
          Discard
        </Button>
        <Button variant="primary" disabled={!dirty} onClick={save} aria-describedby="storage-note">
          Save preferences
        </Button>
      </div>
    </Panel>
  );
}

/* Organization and platform settings: fixture values with a simulated change flow ---------- */

function OrganizationSettings({ query, preview }: { query: string; preview: PreviewParams }) {
  const rows = registry.filter((def) => !def.permittedScopes.includes("user") && matches(def, query));
  const [editing, setEditing] = useState<SettingDef | null>(null);
  const [input, setInput] = useState("");
  const [outcome, setOutcome] = useState<ChangeResult | null>(null);

  const role = preview.role;
  const currentValue = (def: SettingDef) => resolveEffective(def, undefined).value;

  function open(def: SettingDef) {
    setEditing(def);
    setInput(String(currentValue(def)));
    setOutcome(null);
  }

  function submit() {
    if (!editing) return;
    setOutcome(
      evaluateChange({
        def: editing,
        role,
        scope: "organization",
        value: input.trim() === "" ? Number.NaN : Number(input),
        currentValue: currentValue(editing),
        expectedRevision: ORG_SETTINGS_REVISION,
        currentRevision: ORG_SETTINGS_REVISION,
      }),
    );
  }

  return (
    <Panel aria-labelledby="org-heading">
      <PanelHeader
        id="org-heading"
        title="Organization and platform"
        description="Shared by everyone in Northwind Labs. Changing these needs an administrator, and the server decides."
        actions={
          <Link href={withPreview("/organization/policy", preview)} {...buttonProps({ variant: "ghost", size: "sm" })}>
            Organization policy
          </Link>
        }
      />
      {rows.length === 0 ? (
        <div style={{ padding: "var(--af-panel-padding)" }}>
          <p className="muted" style={{ margin: 0 }}>No organization setting matches your search.</p>
        </div>
      ) : null}
      {rows.map((def) => {
        const eff = resolveEffective(def, undefined);
        const canTry = def.permittedScopes.includes("organization");
        return (
          <div className="setting-row" key={def.key}>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold">{def.label}</h3>
              <p className="muted" style={{ margin: "0.25rem 0 0" }}>
                {def.description}
              </p>
              <RowMeta def={def} source={eff.source} />
              {def.restriction ? (
                <p className="subtle text-xs" style={{ margin: "0.5rem 0 0" }}>
                  Limit: {def.restriction.max} {def.unit} ({def.restriction.scope}).
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              <span className="tabular text-lg font-semibold">
                {String(eff.value)}
                {def.unit ? <span className="muted text-xs font-normal"> {def.unit}</span> : null}
              </span>
              {eff.locked ? (
                <Badge tone="neutral">
                  <LockKeyhole size={12} aria-hidden="true" />
                  Locked
                </Badge>
              ) : canTry ? (
                <Button size="sm" variant="secondary" onClick={() => open(def)}>
                  Request change
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        titleId="change-title"
        actions={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Close
            </Button>
            <Button variant="primary" onClick={submit}>
              Submit change
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="stack" style={{ gap: "1rem" }}>
            <div>
              <h2 id="change-title" className="af-panel-title">
                Change {editing.label.toLowerCase()}
              </h2>
              <p className="af-panel-description">
                Scope: organization · Effect: {effectLabel[editing.effect].toLowerCase()}
              </p>
            </div>
            <dl className="tabular" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "0.25rem 1rem", margin: 0 }}>
              <dt className="muted">Current</dt>
              <dd style={{ margin: 0 }}>
                {String(currentValue(editing))} {editing.unit}
              </dd>
              <dt className="muted">Revision</dt>
              <dd style={{ margin: 0 }}>{ORG_SETTINGS_REVISION}</dd>
              <dt className="muted">Your role</dt>
              <dd style={{ margin: 0 }}>{role}</dd>
            </dl>
            <TextField
              label={`New value (${editing.unit})`}
              hint={editing.bounds ? `Allowed: ${editing.bounds.min} to ${editing.bounds.max}.` : undefined}
              inputMode="numeric"
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                setOutcome(null);
              }}
            />
            {outcome ? (
              outcome.ok ? (
                <Alert tone="info" title="Accepted by the rules, not saved">
                  {outcome.oldValue} → {outcome.newValue} {editing.unit}. This preview has no settings
                  service, so nothing changed. With the 3A API in place the server records this change
                  with its reason and revision.
                </Alert>
              ) : (
                <Alert tone="danger" title={`Rejected: ${outcome.code.replaceAll("_", " ")}`}>
                  {outcome.message} <span className="subtle">(Simulated server response, isolated fixture.)</span>
                </Alert>
              )
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </Panel>
  );
}

export function SettingsScreen({ preview }: { preview: PreviewParams }) {
  const [query, setQuery] = useState("");
  return (
    <div className="stack">
      <div style={{ maxWidth: "26rem" }}>
        <TextField
          label="Search settings"
          type="search"
          value={query}
          placeholder="Name, key or description"
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
        />
      </div>
      <PersonalPreferences query={query} />
      <OrganizationSettings query={query} preview={preview} />
      {query && <SearchHint />}
    </div>
  );
}

function SearchHint() {
  return (
    <EmptyState icon={<Search size={20} />} title="Searching all settings" headingLevel={3}>
      Results are filtered in both sections above.
    </EmptyState>
  );
}
