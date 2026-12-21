"use client";

import { Building2, Laptop, LogOut, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, Badge, Button, Panel, PanelBody, PanelHeader, SegmentedControl, SelectField, Switch, TextField } from "@agentforge/ui/react";
import { PAGE_SIZES, resetPref, setPref, useOverrides, usePrefs, type Density, type PageSize, type ThemePref } from "@/lib/prefs";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { entryById, type AccountSection } from "@/preview/routes";
import { useStore } from "@/preview/store";
import { ConfirmDialog, DetailList, PageHeader, RouteTabs, Sim, Status, Time } from "@/components/workspace/ui";

const ENTRY: Record<AccountSection, string> = { profile: "profile", preferences: "preferences", sessions: "sessions", organizations: "organizations" };

export function AccountScreen({ section }: { section: AccountSection }) {
  const entry = entryById(ENTRY[section]);
  return (
    <div className="stack" style={{ maxWidth: "52rem" }}>
      <PageHeader title={entry?.label ?? "Account"} lede={LEDE[section]} entry={entry} />
      <RouteTabs label="Account" tabs={[
        { href: "/account/profile", label: "Profile" },
        { href: "/account/preferences", label: "Preferences" },
        { href: "/account/sessions", label: "Sessions" },
        { href: "/account/organizations", label: "Organizations" },
      ]} />
      {section === "profile" ? <Profile /> : section === "preferences" ? <Preferences /> : section === "sessions" ? <Sessions /> : <Organizations />}
    </div>
  );
}

const LEDE: Record<AccountSection, string> = {
  profile: "How you appear to others in every organization.",
  preferences: "How the workspace looks on this device.",
  sessions: "Where you are signed in. Revoke any session you don't recognise.",
  organizations: "Organizations you belong to, and invitations waiting for you.",
};

const TIMEZONES = ["UTC", "UTC-08:00", "UTC-05:00", "UTC+01:00", "UTC+05:30", "UTC+08:00", "UTC+10:00"];

/* Profile ----------------------------------------------------------------------------------- */

function Profile() {
  const ctx = useOrgContext();
  const store = useStore();
  const p = ctx.data.profile;
  const [draft, setDraft] = useState({ name: p.name, displayName: p.displayName, title: p.title, timezone: p.timezone });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof draft, string>>>({});
  const dirty = draft.name !== p.name || draft.displayName !== p.displayName || draft.title !== p.title || draft.timezone !== p.timezone;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const errs: typeof errors = {};
    if (draft.name.trim().length < 2) errs.name = "Enter your full name (at least 2 characters).";
    else if (draft.name.length > 80) errs.name = "The name can be at most 80 characters.";
    if (draft.displayName.length > 30) errs.displayName = "A display name can be at most 30 characters.";
    if (draft.title.length > 60) errs.title = "The title can be at most 60 characters.";
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      document.getElementById(`profile-${first}`)?.focus();
      return;
    }
    store.updateProfile({ name: draft.name.trim(), displayName: draft.displayName.trim(), title: draft.title.trim(), timezone: draft.timezone });
  }

  return (
    <>
      <form onSubmit={onSubmit} noValidate>
        <Panel>
          <PanelHeader title="Your details" />
          <PanelBody>
            <div className="form-grid">
              <TextField id="profile-name" label="Full name" value={draft.name} error={errors.name} autoComplete="off" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              <TextField id="profile-displayName" label="Display name (optional)" hint="Used in greetings." value={draft.displayName} error={errors.displayName} autoComplete="off" onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} />
              <TextField id="profile-title" label="Title (optional)" value={draft.title} error={errors.title} autoComplete="off" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              <SelectField id="profile-timezone" label="Time zone" value={draft.timezone} onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}>
                {TIMEZONES.map((t) => <option key={t} value={t}>{t}</option>)}
              </SelectField>
            </div>
          </PanelBody>
          <div className="form-actions">
            <Sim>Saved to this preview only</Sim><span style={{ flex: 1 }} />
            <Button variant="ghost" disabled={!dirty} onClick={() => { setDraft({ name: p.name, displayName: p.displayName, title: p.title, timezone: p.timezone }); setErrors({}); }}>Discard</Button>
            <Button type="submit" variant="primary" disabled={!dirty}>Save profile</Button>
          </div>
        </Panel>
      </form>
      <Panel>
        <PanelHeader title="Sign-in and security" description="Managed by your identity provider, not by AgentForge." />
        <PanelBody>
          <DetailList items={[
            { term: "Email", value: <span className="break-anywhere">{p.email}</span> },
            { term: "Password and passkeys", value: "Changed at the identity provider. AgentForge never sees your password." },
            { term: "Multi-factor authentication", value: "Configured at the identity provider." },
          ]} />
          <p className="text-xs subtle" style={{ marginBottom: 0 }}>In the product, “Manage at identity provider” opens the provider’s own account page (3B). No provider is connected in this preview.</p>
        </PanelBody>
      </Panel>
    </>
  );
}

/* Preferences ------------------------------------------------------------------------------- */

function PrefRow({ label, hint, inherited, overridden, onReset, children }: { label: string; hint: string; inherited: string; overridden: boolean; onReset: () => void; children: ReactNode }) {
  return (
    <li className="setting-row">
      <div className="min-w-0 setting-text">
        <span className="font-medium">{label}</span>
        <div className="meta-line" style={{ marginTop: "0.25rem" }}>
          <Badge tone={overridden ? "accent" : "neutral"}>{overridden ? "Your choice" : "Inherited"}</Badge>
          {overridden ? <span>would otherwise be {inherited}</span> : null}
        </div>
        <p className="text-sm muted" style={{ margin: "0.375rem 0 0" }}>{hint}</p>
      </div>
      <div className="setting-control">
        {children}
        {overridden ? <Button size="sm" variant="ghost" onClick={onReset}>Reset<span className="af-sr-only"> {label}</span></Button> : null}
      </div>
    </li>
  );
}

function Preferences() {
  const ctx = useOrgContext();
  const prefs = usePrefs();
  const overrides = useOverrides();
  const orgSize = ctx.org ? ctx.data.orgSettings[ctx.org.id]?.["tables.defaultPageSize"] : null;
  const inheritedSize = typeof orgSize === "number" ? orgSize : 10;
  const size = overrides["tables.defaultPageSize"] ?? inheritedSize;
  const orgMax = ctx.org?.slug === "northwind" ? 25 : 50;
  const [sizeError, setSizeError] = useState<string | undefined>();

  return (
    <>
      <Alert tone="info" title="Stored in this browser">These four display preferences are the only things the preview keeps between visits (in localStorage, on this device). Nothing else, including roles and sample data, is stored.</Alert>
      <Panel>
        <PanelHeader title="Display" />
        <ul className="setting-list">
          <PrefRow label="Theme" hint="System follows your operating system's setting." inherited="Dark" overridden={overrides["ui.theme"] !== undefined} onReset={() => resetPref("ui.theme")}>
            <SegmentedControl name="pref-theme" legend="Theme" value={prefs["ui.theme"]} onChange={(v: ThemePref) => setPref("ui.theme", v)} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "System" }]} />
          </PrefRow>
          <PrefRow label="Density" hint="Compact fits more rows on screen." inherited="Comfortable" overridden={overrides["ui.density"] !== undefined} onReset={() => resetPref("ui.density")}>
            <SegmentedControl name="pref-density" legend="Density" value={prefs["ui.density"]} onChange={(v: Density) => setPref("ui.density", v)} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
          </PrefRow>
          <PrefRow label="Collapse the sidebar" hint="Show the navigation as icons on wide screens." inherited="Off" overridden={overrides["ui.sidebar.collapsed"] !== undefined} onReset={() => resetPref("ui.sidebar.collapsed")}>
            <Switch checked={prefs["ui.sidebar.collapsed"]} label="Collapse the sidebar" onCheckedChange={(v) => setPref("ui.sidebar.collapsed", v)} />
          </PrefRow>
          <PrefRow label="Rows per page" hint={`Your organization (${ctx.org?.name}) sets ${inheritedSize}${orgMax < 50 ? ` and allows at most ${orgMax}` : ""}.`} inherited={`${inheritedSize} (organization)`} overridden={overrides["tables.defaultPageSize"] !== undefined} onReset={() => { resetPref("tables.defaultPageSize"); setSizeError(undefined); }}>
            <div className="stack" style={{ gap: "0.25rem" }}>
              <select aria-label="Rows per page" className="af-select" value={size} aria-invalid={sizeError ? true : undefined} aria-describedby={sizeError ? "pref-size-error" : undefined} onChange={(e) => {
                const v = Number(e.target.value) as PageSize;
                if (v > orgMax) { setSizeError(`Your organization limits tables to ${orgMax} rows per page.`); return; }
                setSizeError(undefined);
                setPref("tables.defaultPageSize", v);
              }}>
                {PAGE_SIZES.map((s) => <option key={s} value={s}>{s} rows</option>)}
              </select>
              {sizeError ? <p id="pref-size-error" className="af-error" role="alert">{sizeError}</p> : null}
            </div>
          </PrefRow>
        </ul>
      </Panel>
    </>
  );
}

/* Sessions ---------------------------------------------------------------------------------- */

function Sessions() {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const [revoke, setRevoke] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const sessions = ctx.data.sessions;
  const others = sessions.filter((s) => !s.current && !s.revoked);
  return (
    <>
      <Panel>
        <PanelHeader title="Active sessions" description="Addresses are shortened; full addresses are kept only in the security audit." actions={others.length ? <Button size="sm" variant="secondary" onClick={() => setAll(true)}>Sign out everywhere else</Button> : undefined} />
        <ul className="row-list">
          {sessions.map((s) => (
            <li key={s.id} className="list-row" data-revoked={s.revoked || undefined}>
              <div className="flex items-start gap-3 min-w-0">
                <Laptop size={18} aria-hidden="true" className="subtle flex-none" />
                <div className="min-w-0">
                  <span className="font-medium">{s.client} · {s.device}</span>
                  <div className="meta-line"><span>{s.approximateLocation}</span><span aria-hidden="true">·</span><span className="af-mono">{s.address}</span><span aria-hidden="true">·</span><span>signed in <Time iso={s.signedInAt} now={ctx.data.now} /></span><span aria-hidden="true">·</span><span>last seen <Time iso={s.lastSeenAt} now={ctx.data.now} /></span></div>
                </div>
              </div>
              <div className="list-aside">
                {s.current ? <Badge tone="accent">This session</Badge> : s.revoked ? <Status value="revoked" /> : <Button size="sm" variant="ghost" onClick={() => setRevoke(s.id)}>Revoke<span className="af-sr-only"> {s.client} on {s.device}</span></Button>}
              </div>
            </li>
          ))}
        </ul>
      </Panel>
      <p className="text-sm muted">To end this session, use <Link className="underline" href="/auth/signed-out" onClick={(e) => { e.preventDefault(); store.signOut(); router.push("/auth/signed-out"); }}>Sign out</Link> in the account menu.</p>
      <ConfirmDialog open={revoke !== null} onClose={() => setRevoke(null)} title="Revoke this session?" confirmLabel="Revoke (simulated)" danger onConfirm={() => revoke && store.revokeSession(revoke)}>
        <p>That device is signed out within a minute and must sign in again.</p>
      </ConfirmDialog>
      <ConfirmDialog open={all} onClose={() => setAll(false)} title="Sign out everywhere else?" confirmLabel="Revoke others (simulated)" danger onConfirm={() => store.revokeOtherSessions()}>
        <p>{others.length} other {others.length === 1 ? "session is" : "sessions are"} ended. This session stays signed in.</p>
      </ConfirmDialog>
    </>
  );
}

/* Organizations ----------------------------------------------------------------------------- */

function Organizations() {
  const ctx = useOrgContext();
  const store = useStore();
  const [leave, setLeave] = useState<string | null>(null);
  const { data } = ctx;
  const mine = data.memberships.filter((m) => m.userId === data.currentUserId).map((m) => ({ m, org: data.organizations.find((o) => o.id === m.orgId)! })).filter((x) => x.org);
  const invites = data.invitations.filter((i) => i.email === data.profile.email && i.status === "pending");
  const leaving = mine.find((x) => x.org.id === leave);
  return (
    <>
      <Panel>
        <PanelHeader title="Your organizations" description="Data never crosses organizations; switching shows only the chosen one." actions={<Link href="/auth/select-organization?first=1" className="af-btn" data-variant="secondary" data-size="sm"><Plus size={14} aria-hidden="true" /> Create organization</Link>} />
        <ul className="row-list">
          {mine.map(({ m, org }) => {
            const owners = data.memberships.filter((x) => x.orgId === org.id && x.role === "owner").length;
            const soleOwner = m.role === "owner" && owners === 1;
            return (
              <li key={org.id} className="list-row">
                <div className="flex items-start gap-3 min-w-0">
                  <Building2 size={18} aria-hidden="true" className="subtle flex-none" />
                  <div className="min-w-0">
                    <Link href={`/${org.slug}`} className="list-title" onClick={() => store.setLastOrg(org.slug)}>{org.name}</Link>
                    <div className="meta-line"><span>{ROLE_LABELS[m.role]}</span><span aria-hidden="true">·</span><span>{data.plans.find((p) => p.id === org.planId)?.name} plan</span><span aria-hidden="true">·</span><span>joined <Time iso={m.joinedAt} now={data.now} /></span>{org.slug === ctx.slug ? <Badge tone="accent">Current</Badge> : null}</div>
                  </div>
                </div>
                <div className="list-aside">
                  {soleOwner ? <span className="text-xs subtle">Only owner: transfer ownership to leave</span> : <Button size="sm" variant="ghost" onClick={() => setLeave(org.id)}><LogOut size={14} aria-hidden="true" /> Leave<span className="af-sr-only"> {org.name}</span></Button>}
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel>
        <PanelHeader title="Invitations for you" />
        {invites.length === 0 ? <PanelBody><p className="muted">No pending invitations.</p></PanelBody> : (
          <ul className="row-list">
            {invites.map((i) => {
              const org = data.organizations.find((o) => o.id === i.orgId);
              return (
                <li key={i.id} className="list-row">
                  <div className="min-w-0"><span className="font-medium">{org?.name}</span><div className="meta-line"><span>as {ROLE_LABELS[i.role]}</span><span aria-hidden="true">·</span><span>from {ctx.userName(i.invitedBy)}</span><span aria-hidden="true">·</span><span>expires <Time iso={i.expiresAt} now={data.now} /></span></div></div>
                  <div className="list-aside"><Link href={`/auth/invitation/${i.token ?? ""}`} className="af-btn" data-variant="primary" data-size="sm">Review</Link></div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <ConfirmDialog open={leave !== null} onClose={() => setLeave(null)} title={`Leave ${leaving?.org.name}?`} confirmLabel="Leave (simulated)" danger onConfirm={() => {
        if (!leave) return;
        store.leaveOrganization(leave);
        if (leaving?.org.slug === ctx.slug) {
          const next = mine.find((x) => x.org.id !== leave);
          if (next) store.setLastOrg(next.org.slug);
        }
      }}>
        <p>You lose access at once. An owner has to invite you again to return.</p>
      </ConfirmDialog>
    </>
  );
}
