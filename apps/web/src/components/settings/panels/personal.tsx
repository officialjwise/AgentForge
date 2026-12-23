"use client";

import { Laptop, Lock, LogOut, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  SegmentedControl,
  SelectField,
  Switch,
  TextField,
} from "@agentforge/ui/react";
import { ProblemNotice } from "@/components/ProblemNotice";
import { useStepUp } from "@/components/workspace/StepUpDialog";
import { ACCOUNT_ACTIONS, accountActionResult, type AccountAction } from "@/lib/account-actions";
import { ORG_STATUS_LABELS } from "@/lib/org-status";
import { describeProblem } from "@/lib/problems";
import { settingRegistry } from "@/data/preview";
import {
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
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { sectionById, settingAlsoRequires } from "@/preview/settings-nav";
import { useStore } from "@/preview/store";
import type { UserSession } from "@/preview/types";
import { Status, Time } from "@/components/workspace/ui";
import { InlineConfirm } from "../InlineConfirm";
import {
  KeyDetails,
  OrgSettingsForm,
  PersonalSettingRow,
  Row,
  ScopeLine,
  SettingsGroup,
} from "../common";
import { useUnsavedChanges } from "../settings-context";

const TIMEZONES = [
  "UTC",
  "UTC-08:00",
  "UTC-05:00",
  "UTC+01:00",
  "UTC+05:30",
  "UTC+08:00",
  "UTC+10:00",
];

/* Account ------------------------------------------------------------------------------------ */

/**
 * State S2: back from the identity provider, the return address says how the change went. It stays
 * until dismissed, so a reload does not lose it.
 */
function AccountActionBanner() {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const result = accountActionResult(search.get("action"), search.get("action_status"));
  if (!result) return null;
  return (
    <Alert
      tone={result.tone}
      title={result.title}
      actions={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const q = new URLSearchParams(search.toString());
            q.delete("action");
            q.delete("action_status");
            router.replace(`${pathname}?${q.toString()}`);
          }}
        >
          Dismiss
        </Button>
      }
    >
      {result.message}
    </Alert>
  );
}

/**
 * Starts an account change at the identity provider (`GET /api/v1/auth/login?action=…`). In the
 * preview nothing leaves the page: it returns at once as if the change had completed.
 */
function AccountActionButton({ action }: { action: AccountAction }) {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => {
        const q = new URLSearchParams(search.toString());
        q.set("action", action);
        q.set("action_status", "completed");
        router.replace(`${pathname}?${q.toString()}`);
      }}
    >
      {ACCOUNT_ACTIONS[action].start} (simulated)
    </Button>
  );
}

export function AccountPanel() {
  return (
    <>
      <ScopeLine scope="personal" />
      <AccountActionBanner />
      <ProfileForm />
      <SettingsGroup
        id="identity"
        title="Identity"
        description="Your sign-in is managed by your identity provider, not by AgentForge."
      >
        <IdentityRows />
      </SettingsGroup>
      <OrganizationsGroup />
    </>
  );
}

function ProfileForm() {
  const ctx = useOrgContext();
  const store = useStore();
  const p = ctx.data.profile;
  const initial = {
    name: p.name,
    displayName: p.displayName,
    title: p.title,
    timezone: p.timezone,
  };
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof typeof draft, string>>>({});
  const [saved, setSaved] = useState(false);
  // The revision the form was opened on, sent as If-Match; a newer one means a 412 (S6).
  const [openedOn, setOpenedOn] = useState(p.revision ?? 1);
  const [stale, setStale] = useState(false);
  const dirty =
    draft.name !== p.name ||
    draft.displayName !== p.displayName ||
    draft.title !== p.title ||
    draft.timezone !== p.timezone;

  function save(): boolean {
    const errs: typeof errors = {};
    if (draft.name.trim().length < 2) errs.name = "Enter your full name (at least 2 characters).";
    else if (draft.name.length > 80) errs.name = "The name can be at most 80 characters.";
    if (draft.displayName.length > 30)
      errs.displayName = "A display name can be at most 30 characters.";
    if (draft.title.length > 60) errs.title = "The title can be at most 60 characters.";
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      queueMicrotask(() => document.getElementById(`profile-${first}`)?.focus());
      return false;
    }
    const r = store.updateProfile(
      {
        name: draft.name.trim(),
        displayName: draft.displayName.trim(),
        title: draft.title.trim(),
        timezone: draft.timezone,
      },
      openedOn,
    );
    if (!r.ok) {
      setStale(true);
      return false;
    }
    setOpenedOn(openedOn + 1);
    setStale(false);
    setSaved(true);
    return true;
  }
  const discard = () => {
    setDraft(initial);
    setErrors({});
  };
  useUnsavedChanges(dirty, { label: "Profile", save, discard });

  return (
    <SettingsGroup
      id="profile"
      title="Profile"
      description="How you appear to others in every organization."
    >
      {stale ? (
        <ProblemNotice
          view={describeProblem({
            type: "about:blank",
            title: "",
            status: 412,
            code: "precondition.failed",
            retryable: false,
            correlation_id: "corr_sample_0004",
          })}
          actions={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setDraft({
                  name: p.name,
                  displayName: p.displayName,
                  title: p.title,
                  timezone: p.timezone,
                });
                setOpenedOn(p.revision ?? 1);
                setErrors({});
                setStale(false);
              }}
            >
              Load the latest and discard mine
            </Button>
          }
        />
      ) : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        noValidate
        className="sd-form"
      >
        <div className="sd-fields">
          <TextField
            id="profile-name"
            label="Full name"
            value={draft.name}
            error={errors.name}
            autoComplete="off"
            onChange={(e) => {
              setSaved(false);
              setDraft({ ...draft, name: e.target.value });
            }}
          />
          <TextField
            id="profile-displayName"
            label="Display name (optional)"
            hint="Used in greetings."
            value={draft.displayName}
            error={errors.displayName}
            autoComplete="off"
            onChange={(e) => {
              setSaved(false);
              setDraft({ ...draft, displayName: e.target.value });
            }}
          />
          <TextField
            id="profile-title"
            label="Title (optional)"
            value={draft.title}
            error={errors.title}
            autoComplete="off"
            onChange={(e) => {
              setSaved(false);
              setDraft({ ...draft, title: e.target.value });
            }}
          />
          <SelectField
            id="profile-timezone"
            label="Time zone"
            value={draft.timezone}
            onChange={(e) => {
              setSaved(false);
              setDraft({ ...draft, timezone: e.target.value });
            }}
          >
            {TIMEZONES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="sd-savebar" data-dirty={dirty || undefined}>
          <span className="sd-savebar-status" role="status" aria-live="polite">
            {saved && !dirty ? (
              <span className="tone-success">Profile saved.</span>
            ) : dirty ? (
              "Unsaved changes"
            ) : (
              "No unsaved changes"
            )}
          </span>
          <span className="sim-tag">Simulated save</span>
          <Button variant="ghost" disabled={!dirty} onClick={discard}>
            Discard
          </Button>
          <Button type="submit" variant="primary" disabled={!dirty}>
            Save profile
          </Button>
        </div>
      </form>
    </SettingsGroup>
  );
}

function IdentityRows() {
  const ctx = useOrgContext();
  const p = ctx.data.profile;
  return (
    <>
      <Row
        label="Email"
        hint={
          <>
            <span className="break-anywhere">{p.email}</span> ·{" "}
            {p.emailVerified ? "confirmed" : "not confirmed yet"}. Changed at your identity
            provider.
          </>
        }
      >
        <AccountActionButton action="update_email" />
      </Row>
      <Row
        label="Password"
        hint="Changed at your identity provider. AgentForge never sees your password."
      >
        <AccountActionButton action="update_password" />
      </Row>
    </>
  );
}

function OrganizationsGroup() {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const [leave, setLeave] = useState<string | null>(null);
  const { data } = ctx;
  const mine = data.memberships
    .filter((m) => m.userId === data.currentUserId)
    .map((m) => ({ m, org: data.organizations.find((o) => o.id === m.orgId)! }))
    .filter((x) => x.org);
  const invites = data.invitations.filter(
    (i) => i.email === data.profile.email && i.status === "pending",
  );
  return (
    <SettingsGroup
      id="organizations"
      title="Organizations"
      description="Data never crosses organizations; switching shows only the one you choose."
      actions={
        <Link
          href={`/auth/create-organization?return=${encodeURIComponent(`/${ctx.slug}`)}`}
          className="af-btn"
          data-variant="secondary"
          data-size="sm"
        >
          <Plus size={14} aria-hidden="true" /> Create organization
        </Link>
      }
    >
      <ul className="sd-list">
        {mine.map(({ m, org }) => {
          const owners = data.memberships.filter(
            (x) => x.orgId === org.id && x.role === "owner",
          ).length;
          const soleOwner = m.role === "owner" && owners === 1;
          const current = org.slug === ctx.slug;
          return (
            <li key={org.id} className="sd-list-row">
              <div className="sd-list-main">
                <Avatar name={org.name} size="sm" />
                <div className="min-w-0">
                  <span className="sd-row-label">
                    {org.name}{" "}
                    {org.governance === "personal" ? <Badge tone="info">Personal</Badge> : null}{" "}
                    {org.status && org.status !== "active" ? (
                      <Badge tone="danger">{ORG_STATUS_LABELS[org.status]}</Badge>
                    ) : null}
                    {current ? <Badge tone="accent">Current</Badge> : null}
                  </span>
                  <p className="sd-row-hint">
                    {org.governance === "personal" ? "Only you" : ROLE_LABELS[m.role]} ·{" "}
                    {data.plans.find((p) => p.id === org.planId)?.name} plan · joined{" "}
                    <Time iso={m.joinedAt} now={data.now} />
                  </p>
                </div>
              </div>
              <div className="sd-list-actions">
                {!current ? (
                  <Link
                    href={`/${org.slug}`}
                    className="af-btn"
                    data-variant="secondary"
                    data-size="sm"
                    onClick={() => store.setLastOrg(org.slug)}
                  >
                    Open<span className="af-sr-only"> {org.name}</span>
                  </Link>
                ) : null}
                {org.governance === "personal" ? (
                  <span className="text-xs subtle">Stays with your account</span>
                ) : soleOwner ? (
                  <span className="text-xs subtle">Only owner: transfer ownership to leave</span>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setLeave(org.id)}>
                    <LogOut size={14} aria-hidden="true" /> Leave
                    <span className="af-sr-only"> {org.name}</span>
                  </Button>
                )}
              </div>
              {leave === org.id ? (
                <InlineConfirm
                  title={`Leave ${org.name}?`}
                  confirmLabel="Leave (simulated)"
                  danger
                  onCancel={() => setLeave(null)}
                  onConfirm={() => {
                    store.leaveOrganization(org.id);
                    setLeave(null);
                    if (current) {
                      const next = mine.find((x) => x.org.id !== org.id);
                      if (next) {
                        store.setLastOrg(next.org.slug);
                        router.push(`/${next.org.slug}`);
                      }
                    }
                  }}
                >
                  You lose access at once. An owner has to invite you again to return.
                </InlineConfirm>
              ) : null}
            </li>
          );
        })}
      </ul>
      <h5 className="sd-subtitle">Invitations for you</h5>
      {invites.length === 0 ? (
        <p className="sd-empty">No pending invitations.</p>
      ) : (
        <ul className="sd-list">
          {invites.map((i) => {
            const org = data.organizations.find((o) => o.id === i.orgId);
            return (
              <li key={i.id} className="sd-list-row">
                <div className="sd-list-main">
                  <Avatar name={org?.name ?? "?"} size="sm" />
                  <div className="min-w-0">
                    <span className="sd-row-label">{org?.name}</span>
                    <p className="sd-row-hint">
                      As {ROLE_LABELS[i.role]} · from {ctx.userName(i.invitedBy)} · expires{" "}
                      <Time iso={i.expiresAt} now={data.now} />
                    </p>
                  </div>
                </div>
                <div className="sd-list-actions">
                  <Link
                    href={`/auth/invitation/${i.token ?? ""}`}
                    className="af-btn"
                    data-variant="primary"
                    data-size="sm"
                  >
                    Review<span className="af-sr-only"> invitation to {org?.name}</span>
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsGroup>
  );
}

/* Security & login --------------------------------------------------------------------------- */

export function LoginPanel() {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const [revoke, setRevoke] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // Ending sessions asks for a fresh sign-in first (S1, reason `sign_in_again`).
  const stepUp = useStepUp("sign_in_again", "Signing out other sessions");
  const sessions = ctx.data.sessions;
  const others = sessions.filter((s) => !s.current && !s.revoked);
  // `auth.mfa.requirement`: privileged roles always need a second factor; "everyone" extends it.
  const mfaForEveryone = ctx.org
    ? ctx.data.orgSettings[ctx.org.id]?.["auth.mfa.requirement"] === "everyone"
    : false;
  return (
    <>
      <ScopeLine scope="personal" />
      <AccountActionBanner />
      <SettingsGroup
        id="mfa"
        title="Multi-factor authentication"
        description="Your identity provider asks for the second factor. No code is ever typed into AgentForge."
      >
        <Row
          label="Second factor"
          hint="Security keys, passkeys and authenticator apps are registered at your identity provider."
          status={
            <>
              {mfaForEveryone
                ? `${ctx.org?.name} requires a second factor from everyone.`
                : `${ctx.org?.name} requires a second factor from privileged roles before they change anything.`}
            </>
          }
        >
          <span className="flex flex-wrap gap-2">
            <AccountActionButton action="add_passkey" />
            <AccountActionButton action="add_authenticator" />
            <AccountActionButton action="replace_recovery_codes" />
          </span>
        </Row>
      </SettingsGroup>
      <SettingsGroup
        id="sessions"
        title="Sessions"
        description="Where you are signed in. A command line you approved in a browser is part of that browser’s session: signing that browser out signs it out too."
        actions={
          others.length ? (
            <Button size="sm" variant="secondary" onClick={() => setAll(true)}>
              Sign out everywhere else
            </Button>
          ) : undefined
        }
      >
        {all ? (
          <InlineConfirm
            title="Sign out everywhere else?"
            confirmLabel="Revoke others (simulated)"
            danger
            onCancel={() => setAll(false)}
            onConfirm={() => {
              setAll(false);
              stepUp.guard(() => store.revokeOtherSessions());
            }}
          >
            {others.length} other {others.length === 1 ? "session is" : "sessions are"} ended. This
            session stays signed in.
          </InlineConfirm>
        ) : null}
        <ul className="sd-list">
          {sessions.map((s) => (
            <li key={s.id} className="sd-list-row" data-revoked={s.revoked || undefined}>
              <div className="sd-list-main">
                <Laptop size={18} aria-hidden="true" className="subtle flex-none" />
                <div className="min-w-0">
                  <span className="sd-row-label">{sessionLabel(s)}</span>
                  <p className="sd-row-hint">
                    Signed in <Time iso={s.signedInAt} now={ctx.data.now} />{" "}
                    {s.secondFactor ? "with a second factor" : "without a second factor"} · last
                    active <Time iso={s.lastSeenAt} now={ctx.data.now} />
                  </p>
                </div>
              </div>
              <div className="sd-list-actions">
                {s.current ? (
                  <Badge tone="accent">This session</Badge>
                ) : s.revoked ? (
                  <Status value="revoked" />
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setRevoke(s.id)}>
                    Revoke<span className="af-sr-only"> {sessionLabel(s)}</span>
                  </Button>
                )}
              </div>
              {revoke === s.id ? (
                <InlineConfirm
                  title="Revoke this session?"
                  confirmLabel="Revoke (simulated)"
                  danger
                  onCancel={() => setRevoke(null)}
                  onConfirm={() => {
                    setRevoke(null);
                    stepUp.guard(() => store.revokeSession(s.id));
                  }}
                >
                  That device is signed out within a minute and must sign in again.
                </InlineConfirm>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="sd-footnote">
          To end this session, choose{" "}
          <button
            type="button"
            className="sd-text-button"
            onClick={() => {
              store.signOut();
              router.push("/auth/signed-out");
            }}
          >
            Sign out
          </button>{" "}
          here or in the account menu.
        </p>
        {stepUp.dialog}
      </SettingsGroup>
    </>
  );
}

/**
 * 3B sends client identifiers, not labels. The browser application is left out because `device`
 * already names the browser; an identifier this screen doesn't know (a later extension or IDE)
 * reads "Another AgentForge app" rather than breaking.
 */
export function clientLabel(id: string): string | null {
  if (id === "forge-web") return null;
  if (id === "forge-cli") return "Forge CLI";
  return "Another AgentForge app";
}

/** A session in words: the device as the server names it, then any other app signed in through it. */
export function sessionLabel(s: Pick<UserSession, "clients" | "device">): string {
  const apps = [...new Set(s.clients.map(clientLabel).filter((l): l is string => l !== null))];
  const device = s.device ?? "Unknown device";
  return apps.length
    ? `${device} · with ${new Intl.ListFormat("en", { type: "conjunction" }).format(apps)}`
    : device;
}

/* Appearance --------------------------------------------------------------------------------- */

function prefDef(key: PrefKey) {
  return settingRegistry.find((d) => d.key === key)!;
}

export function AppearancePanel() {
  const ctx = useOrgContext();
  const prefs = usePrefs();
  const overrides = useOverrides();
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [sizeError, setSizeError] = useState<string | undefined>();
  const rowsDef = prefDef("tables.defaultPageSize");
  const orgSize = ctx.org ? ctx.data.orgSettings[ctx.org.id]?.["tables.defaultPageSize"] : null;
  const inheritedSize = typeof orgSize === "number" ? orgSize : Number(rowsDef.default);
  const size = overrides["tables.defaultPageSize"] ?? inheritedSize;
  const orgMax = rowsDef.restriction?.scope === "organization" ? rowsDef.restriction.max : Infinity;

  const status = (key: PrefKey, inherited: string) => (
    <>
      {overrides[key] !== undefined ? (
        <>Your choice on this device. Without it: {inherited}.</>
      ) : (
        <>Default: {inherited}.</>
      )}
      {savedKey === key ? <span className="tone-success"> Saved on this device.</span> : null}
    </>
  );
  const choose = <K extends PrefKey>(key: K, value: Prefs[K]) => {
    setPref(key, value);
    setSavedKey(key);
  };
  const reset = (key: PrefKey) => (
    <button
      type="button"
      className="sd-text-button"
      onClick={() => {
        resetPref(key);
        setSavedKey(key);
      }}
    >
      Use default<span className="af-sr-only"> for {prefDef(key).label}</span>
    </button>
  );

  return (
    <>
      <ScopeLine scope="personal" />
      <p className="sd-note">
        Kept in this browser only. These four choices are the only things the preview stores between
        visits.
      </p>
      <SettingsGroup id="display" title="Display">
        <Row
          id="pref-ui.theme"
          label="Theme"
          hint={prefDef("ui.theme").description}
          status={status("ui.theme", "Dark")}
          details={
            <KeyDetails
              def={prefDef("ui.theme")}
              source={overrides["ui.theme"] ? "This device" : "Built-in default"}
            />
          }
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
          {overrides["ui.theme"] !== undefined ? reset("ui.theme") : null}
        </Row>
        <Row
          id="pref-ui.density"
          label="Density"
          hint={prefDef("ui.density").description}
          status={status("ui.density", "Comfortable")}
          details={
            <KeyDetails
              def={prefDef("ui.density")}
              source={overrides["ui.density"] ? "This device" : "Built-in default"}
            />
          }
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
          {overrides["ui.density"] !== undefined ? reset("ui.density") : null}
        </Row>
        <Row
          id="row-pref-ui.sidebar.collapsed"
          label="Collapse the sidebar"
          labelFor="pref-ui.sidebar.collapsed"
          hint="Show the navigation as icons on wide screens. The toggle at the top of the sidebar does the same."
          status={status("ui.sidebar.collapsed", "Off")}
          details={
            <KeyDetails
              def={prefDef("ui.sidebar.collapsed")}
              source={
                overrides["ui.sidebar.collapsed"] !== undefined ? "This device" : "Built-in default"
              }
            />
          }
        >
          <Switch
            id="pref-ui.sidebar.collapsed"
            checked={prefs["ui.sidebar.collapsed"]}
            label="Collapse the sidebar"
            onCheckedChange={(v) => choose("ui.sidebar.collapsed", v)}
          />
          {overrides["ui.sidebar.collapsed"] !== undefined ? reset("ui.sidebar.collapsed") : null}
        </Row>
      </SettingsGroup>
      <SettingsGroup id="tables" title="Tables">
        <Row
          id="row-pref-tables.defaultPageSize"
          label="Rows per page"
          labelFor="pref-tables.defaultPageSize"
          hint={`${ctx.org?.name} uses ${inheritedSize}${Number.isFinite(orgMax) ? ` and allows at most ${orgMax}` : ""}. Choose fewer for yourself.`}
          status={status("tables.defaultPageSize", `${inheritedSize} rows from ${ctx.org?.name}`)}
          error={sizeError}
          details={
            <KeyDetails
              def={rowsDef}
              source={
                overrides["tables.defaultPageSize"]
                  ? "This device"
                  : `Organization: ${ctx.org?.name}`
              }
            />
          }
        >
          <select
            id="pref-tables.defaultPageSize"
            className="af-select sd-select"
            value={size}
            aria-invalid={sizeError ? true : undefined}
            onChange={(e) => {
              const v = Number(e.target.value) as PageSize;
              if (v > orgMax) {
                setSizeError(
                  `${rowsDef.restriction?.reason ?? "Not allowed."} Your choice was not saved.`,
                );
                return;
              }
              setSizeError(undefined);
              choose("tables.defaultPageSize", v);
            }}
          >
            {PAGE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s} rows
              </option>
            ))}
          </select>
          {overrides["tables.defaultPageSize"] !== undefined
            ? reset("tables.defaultPageSize")
            : null}
        </Row>
      </SettingsGroup>
    </>
  );
}

/* Notifications ------------------------------------------------------------------------------ */

export function NotificationsPanel() {
  const ctx = useOrgContext();
  const personal = settingRegistry.filter((d) => d.section === "personal-notifications");
  const isCategory = (key: string) => key.startsWith("notifications.me.category.");
  // Billing messages reach only people who can open Billing; others don't see the preference.
  const applies = (key: string) => {
    const required = settingAlsoRequires(key);
    const cap = required ? (sectionById(required)?.capability ?? null) : null;
    return cap === null || ctx.can(cap);
  };
  return (
    <>
      <SettingsGroup
        id="yours"
        title="Your notifications"
        description="Saved for your account as you change them."
      >
        <ScopeLine scope="personal" />
        {personal
          .filter((d) => !isCategory(d.key))
          .map((def) => (
            <PersonalSettingRow key={def.key} def={def} />
          ))}
      </SettingsGroup>
      <SettingsGroup
        id="categories"
        title="By category"
        description="Where updates reach you: by email and in the inbox, in the inbox only, or not at all."
      >
        <Row
          label={
            <span className="inline-flex items-center gap-1.5">
              <Lock size={14} aria-hidden="true" />
              Always sent
            </span>
          }
          hint="Account security, sign-in changes, access granted to AgentForge staff, critical incidents and failed payments always reach you by email and in the inbox. They can’t be turned off."
        >
          <span className="text-sm muted">Email and in app</span>
        </Row>
        {personal
          .filter((d) => isCategory(d.key) && applies(d.key))
          .map((def) => (
            <PersonalSettingRow key={def.key} def={def} />
          ))}
      </SettingsGroup>
      <div className="sd-divider" />
      <ScopeLine scope="organization" />
      <OrgSettingsForm
        label="Organization notification rules"
        groups={[
          {
            id: "rules",
            title: "Organization rules",
            description: "Who is told about approvals, digests and security findings.",
            section: "notifications",
          },
        ]}
      />
    </>
  );
}
