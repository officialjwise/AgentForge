"use client";

import { useState } from "react";
import { SegmentedControl, Switch } from "@agentforge/ui/react";
import { PersonalScopeLine, Row, SettingsGroup } from "@/components/settings/layout";
import {
  DEFAULT_PREFS,
  PAGE_SIZES,
  resetPref,
  setPref,
  useOverrides,
  usePrefs,
  type Density,
  type PageSize,
  type PrefKey,
  type Prefs,
  type ThemePref,
} from "@/lib/prefs";
import { PREF_COPY } from "@/lib/prefs-copy";

const DEFAULT_WORDS: Record<PrefKey, string> = {
  "ui.theme": "Dark",
  "ui.density": "Comfortable",
  "ui.sidebar.collapsed": "Off",
  "tables.defaultPageSize": `${DEFAULT_PREFS["tables.defaultPageSize"]} rows`,
};

/**
 * Settings → Appearance in the live app. These four choices stay in this browser (`af-web-prefs`);
 * no operation of the API keeps them (docs/api/customer-web-integration.md, "Account").
 */
export function LiveAppearancePanel() {
  const prefs = usePrefs();
  const overrides = useOverrides();
  const [savedKey, setSavedKey] = useState<PrefKey | null>(null);

  const status = (key: PrefKey) => (
    <>
      {overrides[key] !== undefined ? (
        <>Your choice on this device. Without it: {DEFAULT_WORDS[key]}.</>
      ) : (
        <>Default: {DEFAULT_WORDS[key]}.</>
      )}
      {savedKey === key ? <span className="tone-success"> Saved on this device.</span> : null}
    </>
  );
  const choose = <K extends PrefKey>(key: K, value: Prefs[K]) => {
    setPref(key, value);
    setSavedKey(key);
  };
  const reset = (key: PrefKey, label: string) =>
    overrides[key] !== undefined ? (
      <button
        type="button"
        className="sd-text-button"
        onClick={() => {
          resetPref(key);
          setSavedKey(key);
        }}
      >
        Use default<span className="af-sr-only"> for {label}</span>
      </button>
    ) : null;

  return (
    <>
      <PersonalScopeLine />
      <p className="sd-note">Kept in this browser only. No other device sees these choices.</p>
      <SettingsGroup id="display" title="Display">
        <Row
          id="pref-ui.theme"
          label={PREF_COPY["ui.theme"].label}
          hint={PREF_COPY["ui.theme"].description}
          status={status("ui.theme")}
        >
          <SegmentedControl
            name="pref-theme"
            legend="Theme"
            value={prefs["ui.theme"]}
            onChange={(v: ThemePref) => choose("ui.theme", v)}
            options={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "system", label: "System" },
            ]}
          />
          {reset("ui.theme", "Theme")}
        </Row>
        <Row
          id="pref-ui.density"
          label={PREF_COPY["ui.density"].label}
          hint={PREF_COPY["ui.density"].description}
          status={status("ui.density")}
        >
          <SegmentedControl
            name="pref-density"
            legend="Density"
            value={prefs["ui.density"]}
            onChange={(v: Density) => choose("ui.density", v)}
            options={[
              { value: "comfortable", label: "Comfortable" },
              { value: "compact", label: "Compact" },
            ]}
          />
          {reset("ui.density", "Density")}
        </Row>
        <Row
          id="row-pref-ui.sidebar.collapsed"
          label={PREF_COPY["ui.sidebar.collapsed"].label}
          labelFor="pref-ui.sidebar.collapsed"
          hint={PREF_COPY["ui.sidebar.collapsed"].description}
          status={status("ui.sidebar.collapsed")}
        >
          <Switch
            id="pref-ui.sidebar.collapsed"
            checked={prefs["ui.sidebar.collapsed"]}
            label={PREF_COPY["ui.sidebar.collapsed"].label}
            onCheckedChange={(v) => choose("ui.sidebar.collapsed", v)}
          />
          {reset("ui.sidebar.collapsed", PREF_COPY["ui.sidebar.collapsed"].label)}
        </Row>
      </SettingsGroup>
      <SettingsGroup id="tables" title="Tables">
        <Row
          id="row-pref-tables.defaultPageSize"
          label="Rows per page"
          labelFor="pref-tables.defaultPageSize"
          hint="How many rows a table shows before it pages."
          status={status("tables.defaultPageSize")}
        >
          <select
            id="pref-tables.defaultPageSize"
            className="af-select sd-select"
            value={prefs["tables.defaultPageSize"]}
            onChange={(e) => choose("tables.defaultPageSize", Number(e.target.value) as PageSize)}
          >
            {PAGE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s} rows
              </option>
            ))}
          </select>
          {reset("tables.defaultPageSize", "Rows per page")}
        </Row>
      </SettingsGroup>
    </>
  );
}
