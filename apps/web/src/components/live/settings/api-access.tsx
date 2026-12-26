"use client";

import { KeyRound, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, Button, SelectField, TextAreaField, TextField } from "@agentforge/ui/react";
import { apiClient, newIdempotencyKey } from "@/api/client";
import {
  createServiceIdentity,
  disableServiceIdentity,
  listServiceIdentities,
  rotateServiceIdentity,
  type IssuedServiceIdentity,
  type ServiceAction,
  type ServiceIdentity,
} from "@/api/service-identities";
import { CredentialResult } from "@/components/CredentialResult";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { SettingsGroup } from "@/components/settings/layout";
import { useUnsavedChanges } from "@/components/settings/settings-context";
import { allows } from "@/lib/live-sections";
import {
  parsePublicKey,
  serviceBody,
  serviceDraftErrors,
  SERVICE_ACTION_LABELS,
  SERVICE_ACTIONS,
  SERVICE_KIND_LABELS,
  SERVICE_KINDS,
  SERVICE_NAME_MAX,
  type ServiceDraft,
} from "@/lib/live-service-identities";
import type { Problem } from "@/lib/problems";
import { ORG_ROLE_LABELS } from "@/lib/roles";
import { useLiveOrganization } from "./organization";
import { OrganizationScopeLine } from "./people";
import { Loading, LiveProblem, useNow, useRead } from "./shared";

/**
 * Settings → API Access in the live app: the organization's service identities, each a program's
 * own access with the actions it is given. Creating one or issuing it a new credential answers with
 * the credential once (state S8); the secret is held only in this panel's memory until dismissed.
 * What the person may do comes from the membership's `permissions`; the server decides.
 */
export function LiveApiPanel() {
  const org = useLiveOrganization();
  const [loaded, reload] = useRead(() => listServiceIdentities(apiClient(), org.id));
  return (
    <>
      <OrganizationScopeLine />
      {loaded.state === "loading" ? (
        <Loading what="API access" />
      ) : loaded.state === "failed" ? (
        <LiveProblem problem={loaded.problem} retryAfter={loaded.retryAfter} onRetry={reload} />
      ) : (
        <ServiceIdentities first={loaded.data.data} firstCursor={loaded.data.nextCursor} />
      )}
    </>
  );
}

/** What the server answered with a credential in it, until the person dismisses it. */
interface Issued {
  identity: IssuedServiceIdentity;
  rotated: boolean;
}

/** The identity as listed: the fields a read returns, never the issuer or the secret of an answer. */
function listed(i: IssuedServiceIdentity): ServiceIdentity {
  return {
    id: i.id,
    name: i.name,
    kind: i.kind,
    status: i.status,
    client_id: i.client_id,
    credential: i.credential,
    credential_issued_at: i.credential_issued_at,
    allowed_actions: i.allowed_actions,
    created_by: i.created_by,
    revision: i.revision,
    created_at: i.created_at,
    updated_at: i.updated_at,
  };
}

function ServiceIdentities({
  first,
  firstCursor,
}: {
  first: ServiceIdentity[];
  firstCursor: string | null;
}) {
  const org = useLiveOrganization();
  const now = useNow();
  const manage = allows(org, "service_identity.manage");
  const canDisable = allows(org, "service_identity.disable");
  const [items, setItems] = useState(first);
  const [cursor, setCursor] = useState(firstCursor);
  const [more, setMore] = useState<Problem | null>(null);
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [open, setOpen] = useState<{ id: string; action: "rotate" | "disable" } | null>(null);

  const replace = (next: ServiceIdentity) =>
    setItems((list) => list.map((s) => (s.id === next.id ? next : s)));

  const showMore = async () => {
    if (!cursor) return;
    setMore(null);
    const result = await listServiceIdentities(apiClient(), org.id, cursor);
    if (result.ok) {
      setItems((list) => [
        ...list,
        ...result.data.data.filter((s) => !list.some((x) => x.id === s.id)),
      ]);
      setCursor(result.data.nextCursor);
    } else setMore(result.problem);
  };

  return (
    <SettingsGroup
      id="keys"
      title="API keys"
      description={`Each key is a service identity of ${org.name}: a program’s own access, with only the actions you give it.`}
      actions={
        manage && !creating ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCreating(true);
              setIssued(null);
            }}
          >
            <Plus size={14} aria-hidden="true" /> New key
          </Button>
        ) : undefined
      }
    >
      {issued ? (
        <div className="sd-stack">
          <CredentialResult
            issued={issued.identity}
            rotated={issued.rotated}
            name={issued.identity.name}
          />
          <div className="sd-inline-actions">
            <Button size="sm" variant="secondary" onClick={() => setIssued(null)}>
              {issued.identity.client_secret ? "I’ve stored the secret" : "Done"}
            </Button>
          </div>
        </div>
      ) : null}
      {creating ? (
        <NewServiceIdentity
          onCancel={() => setCreating(false)}
          onCreated={(identity) => {
            setCreating(false);
            setItems((list) => [listed(identity), ...list.filter((s) => s.id !== identity.id)]);
            setIssued({ identity, rotated: false });
          }}
        />
      ) : null}
      {items.length === 0 ? (
        <p className="sd-empty">No API keys yet.</p>
      ) : (
        <ul className="sd-list">
          {items.map((s) => (
            <li key={s.id} className="sd-list-row">
              <div className="sd-list-main">
                <KeyRound size={16} aria-hidden="true" className="subtle flex-none" />
                <div className="min-w-0">
                  <span className="sd-row-label">{s.name}</span>
                  <p className="sd-row-hint">
                    {SERVICE_KIND_LABELS[s.kind] ?? s.kind} ·{" "}
                    <span className="af-mono break-anywhere">{s.client_id}</span> ·{" "}
                    {s.credential === "private_key" ? "signs with its own key" : "client secret"} ·
                    issued <Time iso={s.credential_issued_at} now={now} />
                    {s.created_by.name ? ` · by ${s.created_by.name}` : ""}
                  </p>
                  <p className="sd-row-hint">
                    {s.allowed_actions
                      .map((a) => SERVICE_ACTION_LABELS[a as ServiceAction] ?? a)
                      .join(", ")}
                  </p>
                </div>
              </div>
              <div className="sd-list-actions">
                <Badge tone={s.status === "active" ? "success" : "neutral"}>
                  {s.status === "active" ? "Active" : "Disabled"}
                </Badge>
                {manage && s.kind !== "internal" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setOpen({ id: s.id, action: "rotate" })}
                  >
                    {s.status === "active" ? "Rotate…" : "New credential…"}
                    <span className="af-sr-only"> {s.name}</span>
                  </Button>
                ) : null}
                {canDisable && s.status === "active" && s.kind !== "internal" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setOpen({ id: s.id, action: "disable" })}
                  >
                    Disable<span className="af-sr-only"> {s.name}</span>
                  </Button>
                ) : null}
              </div>
              {open?.id === s.id && open.action === "rotate" ? (
                <RotateConfirm
                  identity={s}
                  onCancel={() => setOpen(null)}
                  onRotated={(identity) => {
                    setOpen(null);
                    replace(listed(identity));
                    setCreating(false);
                    setIssued({ identity, rotated: true });
                  }}
                />
              ) : null}
              {open?.id === s.id && open.action === "disable" ? (
                <DisableConfirm
                  identity={s}
                  onCancel={() => setOpen(null)}
                  onDisabled={(identity) => {
                    setOpen(null);
                    replace(identity);
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {more ? <LiveProblem problem={more} /> : null}
      {cursor ? (
        <Button size="sm" variant="ghost" onClick={() => void showMore()}>
          Show more keys
        </Button>
      ) : null}
      {!manage && !canDisable ? (
        <p className="sd-readonly">
          Read-only for {ORG_ROLE_LABELS[org.role]}. Your role can’t create or change API keys.
        </p>
      ) : null}
    </SettingsGroup>
  );
}

const EMPTY: ServiceDraft = {
  name: "",
  kind: "automation",
  actions: ["project.read"],
  credential: "secret",
  publicKey: "",
};

function NewServiceIdentity({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (identity: IssuedServiceIdentity) => void;
}) {
  const org = useLiveOrganization();
  const [draft, setDraft] = useState<ServiceDraft>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);
  const dirty = draft.name.trim() !== "" || draft.publicKey !== "";
  const set = (next: Partial<ServiceDraft>) => setDraft((d) => ({ ...d, ...next }));

  const release = useUnsavedChanges(dirty, {
    label: "New API key",
    save: () => submit(),
    discard: onCancel,
  });

  async function submit(): Promise<boolean> {
    if (busy) return false;
    setProblem(null);
    const found = serviceDraftErrors(draft);
    setErrors(found);
    const firstError = Object.keys(found)[0];
    if (firstError) {
      queueMicrotask(() => document.getElementById(`service-${firstError}`)?.focus());
      return false;
    }
    const body = serviceBody(draft);
    const signature = JSON.stringify(body);
    const key = attempt?.body === signature ? attempt.key : newIdempotencyKey();
    setAttempt({ body: signature, key });
    setBusy(true);
    const result = await createServiceIdentity(apiClient(), org.id, body, key);
    setBusy(false);
    if (result.ok) {
      release();
      onCreated(result.data);
      return true;
    }
    if (result.problem.status === 409 && result.problem.code === "resource.conflict") {
      setErrors({ name: "An API key with this name already exists here." });
      queueMicrotask(() => document.getElementById("service-name")?.focus());
    } else setProblem(result.problem);
    return false;
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  return (
    <form className="sd-inline-form" noValidate onSubmit={onSubmit}>
      {problem ? <LiveProblem problem={problem} /> : null}
      <div className="sd-fields">
        <TextField
          id="service-name"
          label="Name"
          hint="The program that uses it, for example “CI pipeline”."
          value={draft.name}
          maxLength={SERVICE_NAME_MAX}
          error={errors.name}
          autoComplete="off"
          onChange={(e) => set({ name: e.target.value })}
        />
        <SelectField
          id="service-kind"
          label="Kind"
          value={draft.kind}
          onChange={(e) => set({ kind: e.target.value as ServiceDraft["kind"] })}
        >
          {SERVICE_KINDS.map((k) => (
            <option key={k} value={k}>
              {SERVICE_KIND_LABELS[k]}
            </option>
          ))}
        </SelectField>
      </div>
      <fieldset
        className="scope-fieldset"
        aria-describedby={errors.actions ? "service-actions-error" : undefined}
      >
        <legend className="af-label">What it may do</legend>
        <div className="scope-grid">
          {SERVICE_ACTIONS.map((a, i) => (
            <label key={a} className="check-row">
              <input
                id={i === 0 ? "service-actions" : undefined}
                type="checkbox"
                checked={draft.actions.includes(a)}
                onChange={(e) =>
                  set({
                    actions: e.target.checked
                      ? [...draft.actions, a]
                      : draft.actions.filter((x) => x !== a),
                  })
                }
              />
              <span className="text-sm">{SERVICE_ACTION_LABELS[a]}</span>
            </label>
          ))}
        </div>
        {errors.actions ? (
          <p id="service-actions-error" className="af-error">
            {errors.actions}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="scope-fieldset">
        <legend className="af-label">Credential</legend>
        <label className="check-row">
          <input
            type="radio"
            name="service-credential"
            checked={draft.credential === "secret"}
            onChange={() => set({ credential: "secret" })}
          />
          <span className="text-sm">A client secret, shown once after it is created</span>
        </label>
        <label className="check-row">
          <input
            type="radio"
            name="service-credential"
            checked={draft.credential === "key"}
            onChange={() => set({ credential: "key" })}
          />
          <span className="text-sm">
            The program’s own public key: it signs with a private key that never leaves it, and no
            secret is ever shown
          </span>
        </label>
        {draft.credential === "key" ? (
          <TextAreaField
            id="service-publicKey"
            label="Public key (JSON Web Key, EC P-256)"
            hint="Only kty, crv, x and y. Never paste the private key."
            rows={4}
            className="af-mono"
            value={draft.publicKey}
            error={errors.publicKey}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => set({ publicKey: e.target.value })}
          />
        ) : null}
      </fieldset>
      <div className="sd-inline-actions">
        <Button
          variant="ghost"
          onClick={() => {
            release();
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          Create key
        </Button>
      </div>
    </form>
  );
}

function RotateConfirm({
  identity,
  onCancel,
  onRotated,
}: {
  identity: ServiceIdentity;
  onCancel: () => void;
  onRotated: (identity: IssuedServiceIdentity) => void;
}) {
  const org = useLiveOrganization();
  const signs = identity.credential === "private_key";
  const [publicKey, setPublicKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);
  const confirm = async () => {
    if (busy) return;
    setProblem(null);
    let key = null;
    if (signs) {
      const parsed = parsePublicKey(publicKey);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      key = parsed.key;
    }
    setError(null);
    const signature = JSON.stringify(key);
    const idempotency = attempt?.body === signature ? attempt.key : newIdempotencyKey();
    setAttempt({ body: signature, key: idempotency });
    setBusy(true);
    const result = await rotateServiceIdentity(apiClient(), org.id, identity.id, key, idempotency);
    setBusy(false);
    if (result.ok) onRotated(result.data);
    else setProblem(result.problem);
  };
  return (
    <InlineConfirm
      title={`Issue ${identity.name} a new credential?`}
      confirmLabel={identity.status === "active" ? "Rotate" : "Issue a new credential"}
      danger
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    >
      <p>
        It gets a new client ID and{" "}
        {signs ? "signs with the new public key you give it" : "a new secret, shown once"}. The
        current credential and its tokens stop working at once.
        {identity.status === "disabled" ? " It becomes active again." : ""}
      </p>
      {signs ? (
        <TextAreaField
          id={`rotate-key-${identity.id}`}
          label="New public key (JSON Web Key, EC P-256)"
          rows={3}
          className="af-mono"
          value={publicKey}
          error={error ?? undefined}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setPublicKey(e.target.value)}
        />
      ) : null}
      {problem ? <LiveProblem problem={problem} /> : null}
    </InlineConfirm>
  );
}

function DisableConfirm({
  identity,
  onCancel,
  onDisabled,
}: {
  identity: ServiceIdentity;
  onCancel: () => void;
  onDisabled: (identity: ServiceIdentity) => void;
}) {
  const org = useLiveOrganization();
  const [key] = useState(newIdempotencyKey);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    const result = await disableServiceIdentity(apiClient(), org.id, identity.id, key);
    setBusy(false);
    if (result.ok) onDisabled(result.data);
    else setProblem(result.problem);
  };
  return (
    <InlineConfirm
      title={`Disable ${identity.name}?`}
      confirmLabel="Disable"
      danger
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    >
      <p>
        Its credential and its tokens stop working at once. Only a new credential makes it active
        again. It is kept, because the audit trail names it.
      </p>
      {problem ? <LiveProblem problem={problem} /> : null}
    </InlineConfirm>
  );
}
