"use client";

import { KeyRound, Lock, Plus, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, Panel, PanelBody, PanelHeader, SelectField, Switch, TextField } from "@agentforge/ui/react";
import { safetyInvariants, settingRegistry } from "@/data/preview";
import type { SettingDef, SettingSection } from "@/fixtures/settings";
import type { SettingValue } from "@/lib/settings";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext, type OrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import { ConfirmDialog, PageHeader, RouteTabs, Sim, Status, Time } from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";

const SECTION_BY_ENTRY: Record<string, Exclude<SettingSection, "interface">> = {
  "settings-general": "general",
  "settings-models": "models",
  "settings-notifications": "notifications",
  "settings-security": "security",
  "settings-api": "api",
};

const SECTION_LEDE: Record<Exclude<SettingSection, "interface">, string> = {
  general: "Organization defaults for projects, tables and invitations.",
  models: "Which model profile and effort new tasks start with, and how many may run at once.",
  notifications: "Who is told about approvals, digests and security findings.",
  security: "Sign-in and session requirements for everyone in the organization.",
  api: "Programmatic access with organization API keys.",
};

const EFFECT: Record<SettingDef["effect"], string> = {
  immediately: "Takes effect immediately",
  "next-session": "Takes effect at each member's next sign-in",
  "next-run": "Takes effect for the next task run",
};

function SettingsTabs() {
  const ctx = useOrgContext();
  return (
    <RouteTabs label="Settings sections" tabs={[
      { href: ctx.href("settings"), label: "General" },
      { href: ctx.href("settings/models"), label: "Models" },
      { href: ctx.href("settings/notifications"), label: "Notifications" },
      { href: ctx.href("settings/security"), label: "Security" },
      { href: ctx.href("settings/api"), label: "API access" },
    ]} />
  );
}

/** The effective organization value of a setting and where it comes from. Unset (null) inherits. */
export function orgEffective(def: SettingDef, orgValue: SettingValue | null | undefined) {
  const platform = def.layers.platform;
  if (platform?.locked) return { value: platform.value, source: "platform" as const, locked: true, set: false };
  if (orgValue !== null && orgValue !== undefined) return { value: orgValue, source: "organization" as const, locked: false, set: true };
  if (platform) return { value: platform.value, source: "platform" as const, locked: false, set: false };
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

export function SettingsScreen({ entryId }: ScreenProps) {
  const section = SECTION_BY_ENTRY[entryId] ?? "general";
  const ctx = useOrgContext();
  return (
    <div className="stack" style={{ maxWidth: "60rem" }}>
      <PageHeader title={entryById(entryId)?.label === "General" ? "Settings" : `${entryById(entryId)?.label} settings`} lede={SECTION_LEDE[section]} entry={entryById(entryId)} />
      <SettingsTabs />
      {ctx.org ? <OrgSettingsForm key={`${ctx.org.id}-${section}`} section={section} /> : null}
      {section === "security" ? <Invariants /> : null}
      {section === "api" ? <ApiKeys /> : null}
    </div>
  );
}

function OrgSettingsForm({ section }: { section: Exclude<SettingSection, "interface"> }) {
  const ctx = useOrgContext();
  const store = useStore();
  const org = ctx.org!;
  const values = ctx.data.orgSettings[org.id] ?? {};
  const liveRevision = ctx.data.orgSettingsRevision[org.id] ?? 0;
  const defs = settingRegistry.filter((d) => d.section === section);
  const [openedAt, setOpenedAt] = useState(liveRevision);
  const [draft, setDraft] = useState<Record<string, SettingValue | null>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [reset, setReset] = useState<SettingDef | null>(null);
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

  function save(e: FormEvent) {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    let rev = openedAt;
    let ok = 0;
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
        break;
      } else nextErrors[key] = `${res.message} (simulated server response: ${res.code})`;
    }
    setErrors(nextErrors);
    setOpenedAt(rev);
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => nextErrors[k])));
    if (ok && Object.keys(nextErrors).length === 0) setSaved(`${ok} ${ok === 1 ? "change" : "changes"} saved (simulated). Revision ${rev}.`);
    const first = Object.keys(nextErrors)[0];
    if (first) queueMicrotask(() => document.getElementById(`setting-${first}`)?.focus());
  }

  function reload() {
    setDraft({});
    setErrors({});
    setConflict(null);
    setOpenedAt(liveRevision);
  }

  return (
    <form onSubmit={save} noValidate>
      <Panel>
        <PanelHeader
          title="Organization settings"
          description={<>Revision {openedAt}{liveRevision !== openedAt && !conflict ? " · newer revision available" : ""} · {anyWritable ? `you can edit as ${ROLE_LABELS[ctx.role]}` : `read-only for ${ROLE_LABELS[ctx.role]}`}</>}
          actions={anyWritable ? <Button size="sm" variant="ghost" onClick={() => store.simulateConcurrentEdit(org.id)}>Simulate another admin&apos;s save</Button> : undefined}
        />
        {conflict ? (
          <div className="panel-alert">
            <Alert tone="warning" title="Someone else saved first" actions={<Button size="sm" variant="secondary" onClick={reload}>Load the latest and discard mine</Button>}>
              {conflict} Your unsaved values are kept on screen so you can compare.
            </Alert>
          </div>
        ) : null}
        {saved ? <div className="panel-alert"><Alert tone="success" title="Saved">{saved}</Alert></div> : null}
        <ul className="setting-list">
          {defs.map((def) => (
            <SettingRow key={def.key} def={def} orgValue={values[def.key] ?? null} draftValue={def.key in draft ? draft[def.key]! : undefined} error={errors[def.key]} onChange={(v) => change(def.key, v)} onReset={() => setReset(def)} />
          ))}
        </ul>
        {anyWritable ? (
          <div className="form-actions">
            <Sim>Saved to this preview only</Sim>
            <span style={{ flex: 1 }} />
            <span className="text-sm muted" aria-live="polite">{dirty ? `${Object.keys(draft).length} unsaved ${Object.keys(draft).length === 1 ? "change" : "changes"}` : "No unsaved changes"}</span>
            <Button variant="ghost" disabled={!dirty} onClick={() => { setDraft({}); setErrors({}); }}>Discard</Button>
            <Button type="submit" variant="primary" disabled={!dirty}>Save changes</Button>
          </div>
        ) : null}
      </Panel>
      <ConfirmDialog open={reset !== null} onClose={() => setReset(null)} title={`Reset ${reset?.label.toLowerCase()} to inherit?`} confirmLabel="Reset (simulated)" onConfirm={() => {
        if (!reset) return;
        const res = store.writeOrgSetting(org.id, reset.key, null, ctx.role, openedAt);
        if (res.ok) { setOpenedAt(openedAt + 1); change(reset.key, null); setDraft((d) => { const n = { ...d }; delete n[reset.key]; return n; }); }
        else if (res.code === "stale_revision") setConflict(res.message);
        else setErrors((e) => ({ ...e, [reset.key]: res.message }));
      }}>
        <p>The organization value is removed. The setting then uses {reset ? displayValue(reset, orgEffective(reset, null).value) : ""} from {reset && reset.layers.platform ? "the platform" : "the built-in default"}.</p>
      </ConfirmDialog>
    </form>
  );
}

function SettingRow({ def, orgValue, draftValue, error, onChange, onReset }: { def: SettingDef; orgValue: SettingValue | null; draftValue: SettingValue | null | undefined; error?: string; onChange: (v: SettingValue | null) => void; onReset: () => void }) {
  const ctx = useOrgContext();
  const eff = orgEffective(def, orgValue);
  const writable = (def.writers.organization ?? []).includes(ctx.role) && !eff.locked && entitled(ctx, def);
  const shown = draftValue !== undefined ? (draftValue ?? orgEffective(def, null).value) : eff.value;
  const id = `setting-${def.key}`;
  const hintId = `${id}-hint`;
  const writers = def.writers.organization ?? [];
  const sourceLabel = eff.locked ? "Locked by platform" : eff.source === "organization" ? "Set by organization" : eff.source === "platform" ? "Platform value" : "Default";
  const hint = [
    def.description,
    def.bounds ? `${def.bounds.min} to ${def.bounds.max}${def.unit ? ` ${def.unit}` : ""}.` : null,
    def.zeroMeans ? `${def.zeroMeans}.` : null,
    // An organization's own restriction binds its members, not itself, so only platform limits show here.
    def.restriction?.scope === "platform" ? def.restriction.reason : null,
    EFFECT[def.effect] + ".",
  ].filter(Boolean).join(" ");

  let control;
  if (def.type === "boolean") {
    control = <Switch id={id} checked={Boolean(shown)} label={def.label} describedBy={hintId} disabled={!writable} onCheckedChange={(v) => onChange(v)} />;
  } else if (def.type === "enum" || def.allowed) {
    control = (
      <select id={id} className="af-select" value={String(shown)} disabled={!writable} aria-describedby={hintId} aria-invalid={error ? true : undefined} onChange={(e) => onChange(def.type === "integer" ? Number(e.target.value) : e.target.value)}>
        {(def.allowed ?? []).map((v) => <option key={String(v)} value={String(v)}>{def.labels?.[String(v)] ?? `${v}${def.unit ? ` ${def.unit}` : ""}`}</option>)}
      </select>
    );
  } else {
    control = <input id={id} className="af-input setting-number" type="number" inputMode="numeric" min={def.bounds?.min} max={def.bounds?.max} step={1} value={Number.isNaN(Number(shown)) ? "" : String(shown)} disabled={!writable} aria-describedby={hintId} aria-invalid={error ? true : undefined} onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))} />;
  }

  return (
    <li className="setting-row" data-dirty={draftValue !== undefined || undefined}>
      <div className="min-w-0 setting-text">
        <label htmlFor={id} className="font-medium">{def.label}</label>
        <div className="meta-line" style={{ marginTop: "0.25rem" }}>
          <Badge tone={eff.locked ? "warning" : eff.source === "organization" ? "accent" : "neutral"}>{eff.locked ? <><Lock size={12} aria-hidden="true" /> {sourceLabel}</> : sourceLabel}</Badge>
          {!eff.set && !eff.locked ? <span>inherits {displayValue(def, eff.value)}</span> : null}
          {draftValue !== undefined ? <Badge tone="info">Unsaved</Badge> : null}
          <span className="af-mono text-xs subtle">{def.key}</span>
        </div>
        <p id={hintId} className="text-sm muted" style={{ margin: "0.375rem 0 0" }}>{hint}</p>
        {!entitled(ctx, def) ? <p className="text-sm" style={{ margin: "0.375rem 0 0" }}><Badge tone="neutral">Not in plan</Badge> {def.entitlement!.reason}</p> : null}
        {!writable && entitled(ctx, def) && !eff.locked ? <p className="text-xs subtle" style={{ margin: "0.375rem 0 0" }}>Changed by {writers.length ? writers.map((r) => ROLE_LABELS[r]).join(" or ") : "nobody at this scope"}.</p> : null}
        {error ? <p className="af-error" id={`${id}-error`} role="alert">{error}</p> : null}
      </div>
      <div className="setting-control">
        {control}
        {writable && eff.set ? <Button size="sm" variant="ghost" onClick={onReset}>Reset to inherit<span className="af-sr-only"> for {def.label}</span></Button> : null}
      </div>
    </li>
  );
}

function Invariants() {
  return (
    <Panel>
      <PanelHeader title="Always on" description="Safety rules that no setting can turn off." />
      <ul className="row-list">
        {safetyInvariants.map((s) => (
          <li key={s.title} className="list-row">
            <div className="flex items-start gap-3 min-w-0"><ShieldCheck size={18} aria-hidden="true" className="tone-success flex-none" /><div className="min-w-0"><span className="font-medium">{s.title}</span><p className="text-sm muted" style={{ margin: "0.125rem 0 0" }}>{s.detail}</p></div></div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/* API keys ---------------------------------------------------------------------------------- */

const SCOPES = ["projects:read", "tasks:read", "tasks:create", "evidence:read"] as const;

function ApiKeys() {
  const ctx = useOrgContext();
  const store = useStore();
  const org = ctx.org!;
  const settings = ctx.data.orgSettings[org.id] ?? {};
  const maxDays = Number(settings["api.keys.maxLifetimeDays"] ?? 90);
  const requireExpiry = settings["api.keys.requireExpiry"] !== false;
  const manage = ctx.can("apikeys.manage");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["projects:read"]);
  const [expiry, setExpiry] = useState<string>(String(Math.min(30, maxDays)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<string | null>(null);
  const keys = ctx.scoped.apiKeys;

  function onCreate(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (name.trim().length < 3) errs.name = "Name the key (at least 3 characters) so you know where it is used.";
    else if (keys.some((k) => k.status === "active" && k.name.toLowerCase() === name.trim().toLowerCase())) errs.name = "An active key already has this name.";
    if (scopes.length === 0) errs.scopes = "Choose at least one permission.";
    const days = expiry === "never" ? null : Number(expiry);
    if (days === null && requireExpiry) errs.expiry = "Your organization requires every key to expire.";
    else if (days !== null && (!Number.isInteger(days) || days < 1 || days > maxDays)) errs.expiry = `Choose 1 to ${maxDays} days (the organization maximum).`;
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      document.getElementById(`key-${first}`)?.focus();
      return;
    }
    const key = store.createApiKey(org.id, name.trim(), scopes, days);
    setCreated(key.prefix);
    setCreating(false);
    setName("");
  }

  return (
    <Panel>
      <PanelHeader title="API keys" description={`Keys act as a service identity of ${org.name}. Maximum lifetime ${maxDays} days${requireExpiry ? "; expiry required" : ""}.`}
        actions={manage && !creating ? <Button size="sm" variant="primary" onClick={() => { setCreating(true); setCreated(null); }}><Plus size={14} aria-hidden="true" /> New key</Button> : undefined} />
      {created ? (
        <div className="panel-alert">
          <Alert tone="success" title="Key recorded (simulated)">
            In the product the full secret is shown once, here, and never again. The preview generates no secret: only the prefix <span className="af-mono">{created}</span> exists.
          </Alert>
        </div>
      ) : null}
      {creating ? (
        <form onSubmit={onCreate} noValidate className="panel-form">
          <div className="form-grid">
            <TextField id="key-name" label="Name" hint="Where the key is used, for example “CI pipeline”." value={name} error={errors.name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            <SelectField id="key-expiry" label="Expires after" value={expiry} error={errors.expiry} onChange={(e) => setExpiry(e.target.value)}>
              {[7, 30, 60, 90, 180, 365].filter((d) => d <= maxDays).map((d) => <option key={d} value={d}>{d} days</option>)}
              <option value="never">Never</option>
            </SelectField>
          </div>
          <fieldset className="scope-fieldset" aria-describedby={errors.scopes ? "key-scopes-error" : undefined}>
            <legend className="af-label">Permissions</legend>
            <div className="scope-grid">
              {SCOPES.map((s) => (
                <label key={s} className="check-row">
                  <input id={s === SCOPES[0] ? "key-scopes" : undefined} type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />
                  <span className="af-mono text-sm">{s}</span>
                </label>
              ))}
            </div>
            {errors.scopes ? <p id="key-scopes-error" className="af-error">{errors.scopes}</p> : null}
          </fieldset>
          <div className="flex flex-wrap gap-2 items-center"><Sim>No secret is generated</Sim><span style={{ flex: 1 }} /><Button variant="ghost" onClick={() => { setCreating(false); setErrors({}); }}>Cancel</Button><Button type="submit" variant="primary">Create key</Button></div>
        </form>
      ) : null}
      {keys.length === 0 ? <PanelBody><p className="muted">No API keys yet.</p></PanelBody> : (
        <ul className="row-list">
          {keys.map((k) => (
            <li key={k.id} className="list-row">
              <div className="min-w-0">
                <span className="flex items-center gap-2"><KeyRound size={14} aria-hidden="true" className="subtle" /><span className="font-medium">{k.name}</span></span>
                <div className="meta-line"><span className="af-mono">{k.prefix}…</span><span aria-hidden="true">·</span><span className="af-mono text-xs">{k.scopes.join(" ")}</span><span aria-hidden="true">·</span><span>by {ctx.userName(k.createdBy)}</span><span aria-hidden="true">·</span><span>{k.expiresAt ? <>expires <Time iso={k.expiresAt} now={ctx.data.now} /></> : "no expiry"}</span><span aria-hidden="true">·</span><span>{k.lastUsedAt ? <>used <Time iso={k.lastUsedAt} now={ctx.data.now} /></> : "never used"}</span></div>
              </div>
              <div className="list-aside flex flex-wrap gap-2 justify-end">
                <Status value={k.status} />
                {manage && k.status === "active" ? <Button size="sm" variant="ghost" onClick={() => setRevoke(k.id)}>Revoke<span className="af-sr-only"> {k.name}</span></Button> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!manage ? <div className="panel-foot text-xs subtle">Owners and admins manage API keys.</div> : null}
      <ConfirmDialog open={revoke !== null} onClose={() => setRevoke(null)} title="Revoke this key?" confirmLabel="Revoke (simulated)" danger onConfirm={() => revoke && store.revokeApiKey(revoke)}>
        <p>Anything using it stops working within a minute. This cannot be undone; create a new key instead.</p>
      </ConfirmDialog>
    </Panel>
  );
}
