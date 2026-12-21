"use client";

import { Mail, Plug, Plus, UserMinus, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Avatar, Badge, Button, EmptyState, Panel, PanelBody, PanelHeader, SelectField, TextAreaField, TextField } from "@agentforge/ui/react";
import { PREVIEW_ROLES, ROLE_LABELS, ROLE_SUMMARIES } from "@/preview/capabilities";
import { useOrgContext, type OrgContext } from "@/preview/context";
import { entryById } from "@/preview/routes";
import { useStore } from "@/preview/store";
import type { Integration, PreviewRole } from "@/preview/types";
import { ConfirmDialog, DetailList, FilterSelect, NoResults, NotInOrg, PageHeader, ResultCount, SearchBox, Sim, Status, Time, Toolbar } from "@/components/workspace/ui";
import type { ScreenProps } from "./registry";
import { ListRow, Pager, usePaged } from "./shared";

/** Roles the current preview role may assign: only an owner assigns the owner role. */
function assignableRoles(ctx: OrgContext): readonly PreviewRole[] {
  return ctx.role === "owner" ? PREVIEW_ROLES : PREVIEW_ROLES.filter((r) => r !== "owner");
}

function ownerCount(ctx: OrgContext): number {
  return ctx.scoped.memberships.filter((m) => m.role === "owner").length;
}

/* Members ----------------------------------------------------------------------------------- */

export function Members({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<"all" | PreviewRole>("all");
  const all = ctx.scoped.memberships.map((m) => ({ m, u: ctx.data.users.find((u) => u.id === m.userId)! })).filter((x) => x.u);
  const rows = all.filter(({ m, u }) => (role === "all" || m.role === role) && (!query || `${u.name} ${u.email}`.toLowerCase().includes(query.toLowerCase())));
  const paged = usePaged(rows);
  return (
    <div className="stack">
      <PageHeader title="Members" lede={`People in ${ctx.org?.name}. Each person has one organization role.`} entry={entryById(entryId)}
        actions={ctx.can("invitations.manage") ? <Link className="af-btn" data-variant="primary" href={ctx.href("invitations")}><Mail size={16} aria-hidden="true" /> Invite people</Link> : null} />
      <Panel>
        <PanelBody>
          <Toolbar>
            <SearchBox label="Search members" value={query} onChange={setQuery} placeholder="Name or email" />
            <FilterSelect label="Role" value={role} onChange={setRole} options={[{ value: "all", label: "All roles" }, ...PREVIEW_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))]} />
          </Toolbar>
          <ResultCount shown={rows.length} total={all.length} noun="members" />
        </PanelBody>
        {rows.length === 0 ? <PanelBody><NoResults onClear={() => { setQuery(""); setRole("all"); }} /></PanelBody> : (
          <ul className="row-list">
            {paged.rows.map(({ m, u }) => (
              <li key={u.id} className="list-row">
                <div className="flex items-start gap-3 min-w-0">
                  <Avatar name={u.name} />
                  <div className="min-w-0">
                    <Link href={ctx.href(`members/${u.id}`)} className="list-title">{u.name}{u.id === ctx.data.currentUserId ? " (you)" : ""}</Link>
                    <div className="meta-line"><span className="break-anywhere">{u.email}</span><span aria-hidden="true">·</span><span>{u.title}</span><span aria-hidden="true">·</span><span>{m.lastActiveAt ? <>active <Time iso={m.lastActiveAt} now={ctx.data.now} /></> : "never signed in"}</span></div>
                  </div>
                </div>
                <div className="list-aside"><Badge tone={m.role === "owner" ? "accent" : "neutral"}>{ROLE_LABELS[m.role]}</Badge></div>
              </li>
            ))}
          </ul>
        )}
        <Pager {...paged} label="Members" />
      </Panel>
      <Panel>
        <PanelHeader title="What each role can do" description="The preview's role matrix. In the product the server enforces it on every request." />
        <PanelBody>
          <DetailList items={PREVIEW_ROLES.map((r) => ({ term: ROLE_LABELS[r], value: ROLE_SUMMARIES[r] }))} />
        </PanelBody>
      </Panel>
    </div>
  );
}

export function MemberDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const membership = ctx.scoped.memberships.find((m) => m.userId === params.member);
  const user = ctx.data.users.find((u) => u.id === params.member);
  const [role, setRole] = useState<PreviewRole | null>(null);
  const [confirmRole, setConfirmRole] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!membership || !user) return <NotInOrg kind="Member" back="members" backLabel="All members" />;
  const manage = ctx.can("members.manage");
  const self = user.id === ctx.data.currentUserId;
  const lastOwner = membership.role === "owner" && ownerCount(ctx) === 1;
  const editableByRole = ctx.role === "owner" || membership.role !== "owner";
  const next = role ?? membership.role;
  const teams = ctx.scoped.teams.filter((t) => t.memberIds.includes(user.id));
  const blocked = !manage ? "Only owners and admins can change roles." : !editableByRole ? "Only an owner can change another owner's role." : lastOwner ? "This is the only owner. Make someone else an owner first." : null;

  return (
    <div className="stack" style={{ maxWidth: "56rem" }}>
      <PageHeader title={<span className="flex items-center gap-3"><Avatar name={user.name} /> {user.name}{self ? " (you)" : ""}</span>} lede={`${user.title} · ${user.email}`} />
      <div className="split">
        <Panel>
          <PanelHeader title="Membership" />
          <PanelBody>
            <DetailList items={[
              { term: "Role", value: <Badge tone={membership.role === "owner" ? "accent" : "neutral"}>{ROLE_LABELS[membership.role]}</Badge> },
              { term: "Joined", value: <Time iso={membership.joinedAt} now={ctx.data.now} /> },
              { term: "Last active", value: membership.lastActiveAt ? <Time iso={membership.lastActiveAt} now={ctx.data.now} /> : "Never signed in" },
              { term: "Time zone", value: user.timezone },
              { term: "Teams", value: teams.length ? teams.map((t, i) => <span key={t.id}>{i ? ", " : ""}<Link href={ctx.href(`teams/${t.id}`)}>{t.name}</Link></span>) : "None" },
            ]} />
          </PanelBody>
        </Panel>
        <div className="stack">
          <Panel>
            <PanelHeader title="Change role" />
            <PanelBody>
              {blocked ? <p className="text-sm muted" style={{ marginTop: 0 }}>{blocked}</p> : null}
              <div className="stack" style={{ gap: "1rem" }}>
                <SelectField id="member-role" label="Role" hint={ROLE_SUMMARIES[next]} value={next} disabled={!!blocked} onChange={(e) => setRole(e.target.value as PreviewRole)}>
                  {(editableByRole ? assignableRoles(ctx) : PREVIEW_ROLES).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </SelectField>
                <div><Button variant="primary" disabled={!!blocked || next === membership.role} onClick={() => setConfirmRole(true)}>Save role</Button></div>
              </div>
            </PanelBody>
          </Panel>
          {manage && !self && editableByRole && !lastOwner ? (
            <Panel>
              <PanelHeader title="Remove from organization" />
              <PanelBody>
                <p className="text-sm muted" style={{ marginTop: 0 }}>They lose access at once. Their past work, reviews and evidence records stay.</p>
                <Button variant="danger" onClick={() => setConfirmRemove(true)}><UserMinus size={16} aria-hidden="true" /> Remove {user.name.split(" ")[0]}</Button>
              </PanelBody>
            </Panel>
          ) : null}
        </div>
      </div>
      <ConfirmDialog open={confirmRole} onClose={() => setConfirmRole(false)} title={`Make ${user.name} ${ROLE_LABELS[next].toLowerCase()}?`} confirmLabel="Change role (simulated)" onConfirm={() => { store.changeMemberRole(ctx.org!.id, user.id, next); setRole(null); }}>
        <p>{ROLE_SUMMARIES[next]}</p>
        {self ? <p><strong>This is your own role.</strong> You may lose access to this page.</p> : null}
      </ConfirmDialog>
      <ConfirmDialog open={confirmRemove} onClose={() => setConfirmRemove(false)} title={`Remove ${user.name}?`} confirmLabel="Remove (simulated)" danger onConfirm={() => { store.removeMember(ctx.org!.id, user.id); router.push(ctx.href("members")); }}>
        <p>{user.name} is removed from {ctx.org?.name} and from its teams.</p>
      </ConfirmDialog>
    </div>
  );
}

/* Teams ------------------------------------------------------------------------------------- */

export function Teams({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | undefined>();
  const all = ctx.scoped.teams;
  const manage = ctx.can("teams.manage");

  function onCreate(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (n.length < 2 || n.length > 40) setError("A team name is 2 to 40 characters.");
    else if (all.some((t) => t.name.toLowerCase() === n.toLowerCase())) setError("A team with this name already exists.");
    else {
      const id = store.createTeam(ctx.org!.id, n, description.trim());
      router.push(ctx.href(`teams/${id}`));
      return;
    }
    document.getElementById("team-name")?.focus();
  }

  return (
    <div className="stack">
      <PageHeader title="Teams" lede="Groups of members, used for review assignment and notifications." entry={entryById(entryId)}
        actions={manage && !creating ? <Button variant="primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /> New team</Button> : null} />
      {creating ? (
        <form onSubmit={onCreate} noValidate>
          <Panel>
            <PanelHeader title="New team" />
            <PanelBody>
              <div className="form-grid">
                <TextField id="team-name" label="Name" value={name} error={error} autoComplete="off" onChange={(e) => { setName(e.target.value); if (error) setError(undefined); }} />
                <TextField id="team-description" label="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
            </PanelBody>
            <div className="form-actions"><Sim /><span style={{ flex: 1 }} /><Button variant="ghost" onClick={() => { setCreating(false); setName(""); setError(undefined); }}>Cancel</Button><Button type="submit" variant="primary">Create team</Button></div>
          </Panel>
        </form>
      ) : null}
      {all.length === 0 ? (
        <Panel><PanelBody><EmptyState icon={<Users size={22} />} title="No teams yet">Teams are optional. Create one to route reviews and notifications to a group.</EmptyState></PanelBody></Panel>
      ) : (
        <Panel>
          <ul className="row-list">
            {all.map((t) => <ListRow key={t.id} href={ctx.href(`teams/${t.id}`)} title={t.name} meta={<><span>{t.memberIds.length} members</span>{t.description ? <><span aria-hidden="true">·</span><span>{t.description}</span></> : null}</>} />)}
          </ul>
        </Panel>
      )}
    </div>
  );
}

export function TeamDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const team = ctx.scoped.teams.find((t) => t.id === params.team);
  const [add, setAdd] = useState("");
  if (!team) return <NotInOrg kind="Team" back="teams" backLabel="All teams" />;
  const manage = ctx.can("teams.manage");
  const members = team.memberIds.map((id) => ctx.data.users.find((u) => u.id === id)).filter((u) => !!u);
  const candidates = ctx.scoped.memberships.filter((m) => !team.memberIds.includes(m.userId));
  return (
    <div className="stack" style={{ maxWidth: "52rem" }}>
      <PageHeader title={team.name} lede={team.description || undefined} />
      <Panel>
        <PanelHeader title="Members" description={`${members.length} people`} />
        {members.length === 0 ? <PanelBody><p className="muted">No members yet.</p></PanelBody> : (
          <ul className="row-list">
            {members.map((u) => (
              <li key={u!.id} className="list-row">
                <div className="flex items-center gap-3 min-w-0"><Avatar name={u!.name} size="sm" /><Link href={ctx.href(`members/${u!.id}`)} className="break-anywhere">{u!.name}</Link></div>
                {manage ? <div className="list-aside"><Button size="sm" variant="ghost" onClick={() => store.setTeamMember(team.id, u!.id, false)}>Remove<span className="af-sr-only"> {u!.name} from {team.name}</span></Button></div> : null}
              </li>
            ))}
          </ul>
        )}
        {manage ? (
          <form className="panel-form" onSubmit={(e) => { e.preventDefault(); if (add) { store.setTeamMember(team.id, add, true); setAdd(""); } }}>
            {candidates.length ? (
              <div className="toolbar" style={{ alignItems: "flex-end" }}>
                <SelectField id="team-add" label="Add a member" value={add} onChange={(e) => setAdd(e.target.value)}>
                  <option value="">Choose a person…</option>
                  {candidates.map((m) => <option key={m.userId} value={m.userId}>{ctx.userName(m.userId)}</option>)}
                </SelectField>
                <Button type="submit" variant="secondary" disabled={!add}>Add to team</Button>
              </div>
            ) : <p className="text-sm muted" style={{ margin: 0 }}>Every member of the organization is already on this team.</p>}
          </form>
        ) : null}
      </Panel>
    </div>
  );
}

/* Invitations ------------------------------------------------------------------------------- */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function Invitations({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<PreviewRole>("member");
  const [error, setError] = useState<string | undefined>();
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const [revoke, setRevoke] = useState<string | null>(null);
  const manage = ctx.can("invitations.manage");
  const all = ctx.scoped.invitations;
  const rows = all.filter((i) => status === "all" || i.status === "pending");
  const days = Number((ctx.org && ctx.data.orgSettings[ctx.org.id]?.["org.invitations.expiryDays"]) ?? 7);

  function onInvite(e: FormEvent) {
    e.preventDefault();
    const v = email.trim().toLowerCase();
    let msg: string | undefined;
    if (!v) msg = "Enter an email address.";
    else if (!EMAIL.test(v)) msg = "Enter an email address like name@example.test.";
    else if (ctx.scoped.memberships.some((m) => ctx.data.users.find((u) => u.id === m.userId)?.email === v)) msg = "This person is already a member.";
    else if (all.some((i) => i.email === v && i.status === "pending")) msg = "An invitation to this address is already pending. Resend it instead.";
    if (msg) {
      setError(msg);
      document.getElementById("invite-email")?.focus();
      return;
    }
    store.invite(ctx.org!.id, v, role);
    setEmail("");
    setError(undefined);
  }

  return (
    <div className="stack">
      <PageHeader title="Invitations" lede="Invite people by email. Invitations expire unless accepted." entry={entryById(entryId)} />
      {manage ? (
        <form onSubmit={onInvite} noValidate>
          <Panel>
            <PanelHeader title="Invite someone" description={`Expires after ${days} days (Settings → General). No email is sent from this preview.`} />
            <PanelBody>
              <div className="form-grid">
                <TextField id="invite-email" type="email" label="Email address" value={email} error={error} autoComplete="off" onChange={(e) => { setEmail(e.target.value); if (error) setError(undefined); }} />
                <SelectField id="invite-role" label="Role" hint={ROLE_SUMMARIES[role]} value={role} onChange={(e) => setRole(e.target.value as PreviewRole)}>
                  {assignableRoles(ctx).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </SelectField>
              </div>
            </PanelBody>
            <div className="form-actions"><Sim>No email is sent</Sim><span style={{ flex: 1 }} /><Button type="submit" variant="primary"><Mail size={16} aria-hidden="true" /> Send invitation</Button></div>
          </Panel>
        </form>
      ) : <Alert tone="info" title="Read-only">Owners and admins can invite people.</Alert>}
      <Panel>
        <PanelBody>
          <Toolbar><FilterSelect label="Show" value={status} onChange={setStatus} options={[{ value: "pending", label: "Pending" }, { value: "all", label: "All, including past" }]} /></Toolbar>
          <ResultCount shown={rows.length} total={all.length} noun="invitations" />
        </PanelBody>
        {rows.length === 0 ? <PanelBody><p className="muted">{all.length ? "No pending invitations." : "No invitations have been sent."}</p></PanelBody> : (
          <ul className="row-list">
            {rows.map((i) => (
              <li key={i.id} className="list-row">
                <div className="min-w-0">
                  <span className="break-anywhere font-medium">{i.email}</span>
                  <div className="meta-line"><span>{ROLE_LABELS[i.role]}</span><span aria-hidden="true">·</span><span>by {ctx.userName(i.invitedBy)}</span><span aria-hidden="true">·</span><span>sent <Time iso={i.sentAt} now={ctx.data.now} /></span>{i.status === "pending" ? <><span aria-hidden="true">·</span><span>expires <Time iso={i.expiresAt} now={ctx.data.now} /></span></> : null}{i.resentCount ? <span>resent {i.resentCount}×</span> : null}</div>
                </div>
                <div className="list-aside flex flex-wrap gap-2 justify-end">
                  <Status value={i.status} />
                  {manage && (i.status === "pending" || i.status === "expired") ? <Button size="sm" variant="secondary" onClick={() => store.resendInvitation(i.id)}>Resend<span className="af-sr-only"> to {i.email}</span></Button> : null}
                  {manage && i.status === "pending" ? <Button size="sm" variant="ghost" onClick={() => setRevoke(i.id)}>Revoke<span className="af-sr-only"> invitation to {i.email}</span></Button> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <ConfirmDialog open={revoke !== null} onClose={() => setRevoke(null)} title="Revoke this invitation?" confirmLabel="Revoke (simulated)" danger onConfirm={() => revoke && store.revokeInvitation(revoke)}>
        <p>The link in the email stops working. You can invite the same address again later.</p>
      </ConfirmDialog>
    </div>
  );
}

/* Integrations ------------------------------------------------------------------------------ */

const PROVIDER_NOTES: Record<Integration["provider"], string> = {
  github: "Repositories, branches, pull requests and checks through a GitHub App with per-repository permissions.",
  slack: "Approval requests and alerts posted to chosen channels.",
  linear: "Issues as task sources; status updates when a change merges.",
  notion: "Read selected pages as task context.",
};

export function Integrations({ entryId }: ScreenProps) {
  const ctx = useOrgContext();
  const all = ctx.scoped.integrations;
  return (
    <div className="stack">
      <PageHeader title="Integrations" lede="Services connected to this organization, with the access each one has." entry={entryById(entryId)} />
      {all.length === 0 ? (
        <Panel><PanelBody><EmptyState icon={<Plug size={22} />} title="No integrations">Connect GitHub first; other services are optional.</EmptyState></PanelBody></Panel>
      ) : (
        <div className="card-grid">
          {all.map((i) => (
            <Link key={i.id} href={ctx.href(`integrations/${i.id}`)} className="af-panel card-link">
              <span className="card-head"><Plug size={18} aria-hidden="true" /><span className="card-title">{i.name}</span><Status value={i.state} label={i.state === "not_connected" ? "Not connected" : undefined} /></span>
              <span className="text-sm muted">{PROVIDER_NOTES[i.provider]}</span>
              <span className="meta-line">{i.account ? <span className="break-anywhere">{i.account}</span> : <span>No account linked</span>}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function IntegrationDetail({ params }: ScreenProps) {
  const ctx = useOrgContext();
  const store = useStore();
  const integration = ctx.scoped.integrations.find((i) => i.id === params.integration);
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState("");
  if (!integration) return <NotInOrg kind="Integration" back="integrations" backLabel="All integrations" />;
  const manage = ctx.can("integrations.manage");
  const connected = integration.state === "connected";
  return (
    <div className="stack" style={{ maxWidth: "52rem" }}>
      <PageHeader title={integration.name} lede={PROVIDER_NOTES[integration.provider]}
        actions={manage ? (connected ? <Button variant="secondary" onClick={() => setConfirm(true)}>Disconnect</Button> : <Button variant="primary" onClick={() => store.setIntegrationState(integration.id, "connected")}>{integration.state === "error" ? "Reconnect (simulated)" : "Connect (simulated)"}</Button>) : null} />
      <Alert tone={integration.state === "error" ? "danger" : connected ? "success" : "info"} title={integration.state === "error" ? "Connection error" : connected ? "Connected" : integration.state === "pending" ? "Waiting for approval" : "Not connected"}>
        {integration.detail} {!manage ? "Only owners and admins can change integrations." : null}
      </Alert>
      <Alert tone="info" title="No provider is contacted">Connecting in the preview changes sample data only. The real flow opens the provider’s own consent page in Phase 5.</Alert>
      <Panel>
        <PanelHeader title="Access" />
        <PanelBody>
          <DetailList items={[
            { term: "Account", value: integration.account ?? "None" },
            { term: "Permissions requested", value: integration.scopes.length ? <ul className="bullets">{integration.scopes.map((s) => <li key={s} className="af-mono">{s}</li>)}</ul> : "None" },
            { term: "Connected", value: integration.connectedAt ? <><Time iso={integration.connectedAt} now={ctx.data.now} /> by {ctx.userName(integration.connectedBy)}</> : "Never" },
          ]} />
        </PanelBody>
      </Panel>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title={`Disconnect ${integration.name}?`} confirmLabel="Disconnect (simulated)" danger onConfirm={() => { store.setIntegrationState(integration.id, "not_connected"); setReason(""); }}>
        <p>Everything that depends on it stops: {integration.provider === "github" ? "agents lose repository access and open tasks stop at their next step." : "notifications and links to it stop."}</p>
        <TextAreaField id="disconnect-reason" label="Reason (optional)" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </ConfirmDialog>
    </div>
  );
}
