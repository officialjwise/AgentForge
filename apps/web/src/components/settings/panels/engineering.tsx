"use client";

import { KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { Alert, Button, SelectField, TextField } from "@agentforge/ui/react";
import { CredentialResult } from "@/components/CredentialResult";
import { StepUpDialog } from "@/components/workspace/StepUpDialog";
import { settingRegistry } from "@/data/preview";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { useStore } from "@/preview/store";
import { Status, Time } from "@/components/workspace/ui";
import { InlineConfirm } from "../InlineConfirm";
import {
  OrgSettingsForm,
  PersonalSettingRow,
  ScopeLine,
  SettingsGroup,
  orgEffective,
} from "../common";
import { useUnsavedChanges } from "../settings-context";

/* Models ------------------------------------------------------------------------------------- */

export function ModelsPanel() {
  const ctx = useOrgContext();
  const values = ctx.org ? (ctx.data.orgSettings[ctx.org.id] ?? {}) : {};
  const personal = settingRegistry.filter(
    (d) =>
      (d.section === "models" && d.permittedScopes.includes("user")) ||
      d.section === "personal-models",
  );
  return (
    <>
      <SettingsGroup
        id="yours"
        title="Your defaults"
        description="What a new task of yours starts with. You can still change each task; the workspace policy below always applies."
      >
        <ScopeLine scope="personal" />
        {personal.map((def) => {
          const fromOrg = def.permittedScopes.includes("organization");
          return (
            <PersonalSettingRow
              key={def.key}
              def={def}
              inherited={fromOrg ? orgEffective(def, values[def.key] ?? null).value : undefined}
              inheritedFrom={fromOrg ? ctx.org?.name : undefined}
            />
          );
        })}
      </SettingsGroup>
      <div className="sd-divider" />
      <ScopeLine scope="organization" />
      <OrgSettingsForm
        label="Workspace model policy"
        groups={[
          {
            id: "policy",
            title: "Workspace policy",
            description: "Defaults and limits for everyone in the organization.",
            section: "models",
          },
        ]}
      />
    </>
  );
}

/* API access --------------------------------------------------------------------------------- */

const SCOPES = ["projects:read", "tasks:read", "tasks:create", "evidence:read"] as const;

export function ApiPanel() {
  return (
    <>
      <ScopeLine scope="organization" />
      <ApiKeys />
      <OrgSettingsForm
        label="API key policy"
        groups={[
          {
            id: "key-policy",
            title: "Key policy",
            description: "Limits every new key must meet.",
            section: "api",
          },
        ]}
      />
    </>
  );
}

function ApiKeys() {
  const ctx = useOrgContext();
  const store = useStore();
  const org = ctx.org!;
  const settings = ctx.data.orgSettings[org.id] ?? {};
  const maxDef = settingRegistry.find((d) => d.key === "api.keys.maxLifetimeDays")!;
  const reqDef = settingRegistry.find((d) => d.key === "api.keys.requireExpiry")!;
  const maxDays = Number(orgEffective(maxDef, settings[maxDef.key] ?? null).value);
  const requireExpiry = orgEffective(reqDef, settings[reqDef.key] ?? null).value !== false;
  const manage = ctx.can("apikeys.manage");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["projects:read"]);
  const [expiry, setExpiry] = useState<string>(String(Math.min(30, maxDays)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<string | null>(null);
  const [rotating, setRotating] = useState<string | null>(null);
  const [rotated, setRotated] = useState<{ name: string; prefix: string } | null>(null);
  const keys = ctx.scoped.apiKeys;
  const rotatingKey = rotating ? keys.find((k) => k.id === rotating) : undefined;

  const reset = () => {
    setCreating(false);
    setName("");
    setErrors({});
  };
  function create(): boolean {
    const errs: Record<string, string> = {};
    if (name.trim().length < 3)
      errs.name = "Name the key (at least 3 characters) so you know where it is used.";
    else if (
      keys.some((k) => k.status === "active" && k.name.toLowerCase() === name.trim().toLowerCase())
    )
      errs.name = "An active key already has this name.";
    if (scopes.length === 0) errs.scopes = "Choose at least one permission.";
    const days = expiry === "never" ? null : Number(expiry);
    if (days === null && requireExpiry)
      errs.expiry = "Your organization requires every key to expire.";
    else if (days !== null && (!Number.isInteger(days) || days < 1 || days > maxDays))
      errs.expiry = `Choose 1 to ${maxDays} days (the organization maximum).`;
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      queueMicrotask(() => document.getElementById(`key-${first}`)?.focus());
      return false;
    }
    const key = store.createApiKey(org.id, name.trim(), scopes, days);
    setCreated(key.prefix);
    reset();
    return true;
  }
  useUnsavedChanges(creating && name.trim() !== "", {
    label: "New API key",
    save: create,
    discard: reset,
  });

  return (
    <SettingsGroup
      id="keys"
      title="API keys"
      description={`Keys act as a service identity of ${org.name}. Maximum lifetime ${maxDays} days${requireExpiry ? "; expiry required" : ""}.`}
      actions={
        manage && !creating ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCreating(true);
              setCreated(null);
            }}
          >
            <Plus size={14} aria-hidden="true" /> New key
          </Button>
        ) : undefined
      }
    >
      {rotated ? (
        <CredentialResult
          name={rotated.name}
          rotated
          issued={{
            client_id: rotated.prefix,
            credential: "client_secret",
            client_secret: "sample-value-not-a-secret",
            issuer: "https://identity.example.test",
          }}
          note="Sample values: the preview generates no secret, and nothing here can sign in."
        />
      ) : null}
      {created ? (
        <Alert tone="success" title="Key recorded (simulated)">
          In the product the full secret is shown once, here, and never again. The preview generates
          no secret: only the prefix <span className="af-mono">{created}</span> exists.
        </Alert>
      ) : null}
      {creating ? (
        <form
          className="sd-inline-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <div className="sd-fields">
            <TextField
              id="key-name"
              label="Name"
              hint="Where the key is used, for example “CI pipeline”."
              value={name}
              error={errors.name}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
            <SelectField
              id="key-expiry"
              label="Expires after"
              value={expiry}
              error={errors.expiry}
              onChange={(e) => setExpiry(e.target.value)}
            >
              {[7, 30, 60, 90, 180, 365]
                .filter((d) => d <= maxDays)
                .map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              <option value="never">Never</option>
            </SelectField>
          </div>
          <fieldset
            className="scope-fieldset"
            aria-describedby={errors.scopes ? "key-scopes-error" : undefined}
          >
            <legend className="af-label">Permissions</legend>
            <div className="scope-grid">
              {SCOPES.map((s) => (
                <label key={s} className="check-row">
                  <input
                    id={s === SCOPES[0] ? "key-scopes" : undefined}
                    type="checkbox"
                    checked={scopes.includes(s)}
                    onChange={(e) =>
                      setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))
                    }
                  />
                  <span className="af-mono text-sm">{s}</span>
                </label>
              ))}
            </div>
            {errors.scopes ? (
              <p id="key-scopes-error" className="af-error">
                {errors.scopes}
              </p>
            ) : null}
          </fieldset>
          <div className="sd-inline-actions">
            <span className="sim-tag">No secret is generated</span>
            <Button variant="ghost" onClick={reset}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create key
            </Button>
          </div>
        </form>
      ) : null}
      {keys.length === 0 ? (
        <p className="sd-empty">No API keys yet.</p>
      ) : (
        <ul className="sd-list">
          {keys.map((k) => (
            <li key={k.id} className="sd-list-row">
              <div className="sd-list-main">
                <KeyRound size={16} aria-hidden="true" className="subtle flex-none" />
                <div className="min-w-0">
                  <span className="sd-row-label">{k.name}</span>
                  <p className="sd-row-hint">
                    <span className="af-mono">{k.prefix}…</span> ·{" "}
                    <span className="af-mono">{k.scopes.join(" ")}</span> · by{" "}
                    {ctx.userName(k.createdBy)} ·{" "}
                    {k.expiresAt ? (
                      <>
                        expires <Time iso={k.expiresAt} now={ctx.data.now} />
                      </>
                    ) : (
                      "no expiry"
                    )}{" "}
                    ·{" "}
                    {k.lastUsedAt ? (
                      <>
                        used <Time iso={k.lastUsedAt} now={ctx.data.now} />
                      </>
                    ) : (
                      "never used"
                    )}
                  </p>
                </div>
              </div>
              <div className="sd-list-actions">
                <Status value={k.status} />
                {manage && k.status === "active" ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setRotating(k.id)}>
                      Rotate…<span className="af-sr-only"> {k.name}</span>
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRevoke(k.id)}>
                      Revoke<span className="af-sr-only"> {k.name}</span>
                    </Button>
                  </>
                ) : null}
              </div>
              {revoke === k.id ? (
                <InlineConfirm
                  title="Revoke this key?"
                  confirmLabel="Revoke (simulated)"
                  danger
                  onCancel={() => setRevoke(null)}
                  onConfirm={() => {
                    store.revokeApiKey(k.id);
                    setRevoke(null);
                  }}
                >
                  Anything using it stops working within a minute. This cannot be undone; create a
                  new key instead.
                </InlineConfirm>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <StepUpDialog
        open={rotating !== null}
        onClose={() => setRotating(null)}
        title={`Rotate ${rotatingKey?.name ?? "this key"}?`}
        confirmLabel="Rotate"
        danger
        action="Rotating a credential"
        onConfirm={() => {
          if (!rotating) return;
          const k = store.rotateApiKey(rotating);
          if (k) {
            setCreated(null);
            setRotated({ name: k.name, prefix: k.prefix });
          }
        }}
      >
        <p>
          It gets a new identifier and, unless it signs with its own key, a new secret shown once.
          The current credential and its tokens stop working at once.
        </p>
      </StepUpDialog>
      {!manage ? (
        <p className="sd-readonly">
          Read-only for {ROLE_LABELS[ctx.role]}. Owners and admins manage API keys.
        </p>
      ) : null}
    </SettingsGroup>
  );
}
