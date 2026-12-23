"use client";

import { ChevronRight, Mail, Plug, Plus, ShieldCheck, UserMinus } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Avatar, Badge, Button, SelectField, TextField } from "@agentforge/ui/react";
import { safetyInvariants } from "@/data/preview";
import { PREVIEW_ROLES, ROLE_LABELS, ROLE_SUMMARIES } from "@/preview/capabilities";
import { useOrgContext, type OrgContext } from "@/preview/context";
import { useStore } from "@/preview/store";
import type { Integration, PreviewRole } from "@/preview/types";
import { FilterSelect, NoResults, SearchBox, Status, Time } from "@/components/workspace/ui";
import { Pager, usePaged } from "@/components/screens/shared";
import { StepUpDialog, useStepUp } from "@/components/workspace/StepUpDialog";
import { formatDate } from "@/lib/format";
import { InlineConfirm } from "../InlineConfirm";
import { BackLink, OrgSettingsForm, Row, ScopeLine, SettingsGroup, SettingsLink } from "../common";
import { useSettingsNav, useUnsavedChanges } from "../settings-context";

/** Roles the current role may assign: only an owner assigns the owner role. */
function assignableRoles(ctx: OrgContext): readonly PreviewRole[] {
  return ctx.role === "owner" ? PREVIEW_ROLES : PREVIEW_ROLES.filter((r) => r !== "owner");
}

function ownerCount(ctx: OrgContext): number {
  return ctx.scoped.memberships.filter((m) => m.role === "owner").length;
}

export function NotFoundHere({
  kind,
  back,
  backLabel,
}: {
  kind: string;
  back: string;
  backLabel: string;
}) {
  const ctx = useOrgContext();
  return (
    <div className="sd-missing" role="status">
      <BackLink to={back}>{backLabel}</BackLink>
      <p className="sd-row-label">
        {kind} not found in {ctx.org?.name}
      </p>
      <p className="sd-row-hint">
        It may have been removed, or it belongs to another organization. Organizations never share
        records.
      </p>
    </div>
  );
}

/* General ------------------------------------------------------------------------------------ */

export function GeneralPanel() {
  return (
    <>
      <ScopeLine scope="organization" />
      <WorkspaceTypeGroup />
      <OrgSettingsForm
        label="Organization settings"
        groups={[
          {
            id: "defaults",
            title: "Organization defaults",
            description: "What new projects, invitations and tables start with.",
            section: "general",
          },
          {
            id: "security",
            title: "Security policy",
            description: "Rules every member's sign-in must meet in this organization.",
            section: "security",
          },
        ]}
      />
      <SettingsGroup
        id="always-on"
        title="Always on"
        description="Safety rules no setting can turn off."
      >
        <ul className="sd-list">
          {safetyInvariants.map((s) => (
            <li key={s.title} className="sd-list-row">
              <div className="sd-list-main">
                <ShieldCheck size={16} aria-hidden="true" className="tone-success flex-none" />
                <div className="min-w-0">
                  <span className="sd-row-label">{s.title}</span>
                  <p className="sd-row-hint">{s.detail}</p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </SettingsGroup>
    </>
  );
}

/**
 * Whether this is a personal workspace or an organization (owner decision P2, recorded in
 * coordination records not yet published). A personal workspace can become an organization once,
 * for good: `POST /orgs/{org_id}/convert`, owner only, with a recent second factor.
 */
function WorkspaceTypeGroup() {
  const ctx = useOrgContext();
  const store = useStore();
  const [open, setOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const org = ctx.org;
  if (!org) return null;
  const personal = org.governance === "personal";
  const owner = ctx.membership?.role === "owner";
  const formerOwner = !org.formerOwnerId
    ? null
    : org.formerOwnerId === ctx.data.currentUserId
      ? "your"
      : `${ctx.data.users.find((u) => u.id === org.formerOwnerId)?.name ?? "a former member"}’s`;
  const openCases = ctx.data.investigations.filter((i) => i.orgId === org.id).length;

  return (
    <SettingsGroup
      id="workspace-type"
      title="Workspace type"
      description={
        personal
          ? "A personal workspace has you alone. Nobody can be invited or join."
          : "An organization: members, roles, teams and invitations."
      }
    >
      <Row
        label={personal ? "Personal workspace" : "Organization"}
        hint={
          personal
            ? "In the cases you open here you have the limited role of a personal case owner, without a second person. To work with others, turn it into an organization or create a new organization."
            : org.convertedAt
              ? `This was ${formerOwner ?? "a"} personal workspace until ${formatDate(org.convertedAt)}. Cases from that time stay closed until their handover is approved (Investigations › Cases from the personal workspace).`
              : "It has always been an organization."
        }
        status={
          <Badge tone={personal ? "info" : "neutral"}>{personal ? "Personal" : "Managed"}</Badge>
        }
      >
        {personal && owner ? (
          <Button
            variant="secondary"
            onClick={() => {
              setUnderstood(false);
              setOpen(true);
            }}
          >
            Turn into an organization…
          </Button>
        ) : personal ? (
          <span className="sd-row-hint">Only its owner can turn it into an organization.</span>
        ) : null}
      </Row>
      <StepUpDialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Turn ${org.name} into an organization?`}
        confirmLabel="Turn into an organization"
        danger
        confirmDisabled={!understood}
        action="Turning this workspace into an organization"
        onConfirm={() => store.convertOrganization(org.id)}
      >
        <p>This can’t be undone. Once it is an organization:</p>
        <ul className="dialog-list">
          <li>Other people can be invited, and the rules for organizations apply.</li>
          <li>There is no way back to a personal workspace.</li>
          <li>
            {openCases === 0
              ? "Cases opened here before the change close, for you too, until a security analyst who did not ask approves their handover. There are none at the moment."
              : `Its ${openCases === 1 ? "case closes" : `${openCases} cases close`}, for you too, until a security analyst who did not ask approves the handover.`}
          </li>
          <li>Open evidence export requests are withdrawn.</li>
        </ul>
        <p>
          If you only need a place for a team, create a new organization instead: this workspace
          stays as it is. <Link href="/auth/create-organization">Create an organization</Link>
        </p>
        <label className="check-row">
          <input
            type="checkbox"
            checked={understood}
            onChange={(e) => setUnderstood(e.target.checked)}
          />
          <span>I understand that this is permanent.</span>
        </label>
      </StepUpDialog>
    </SettingsGroup>
  );
}

/* People ------------------------------------------------------------------------------------- */

export function PeoplePanel({ item }: { item: readonly string[] }) {
  const ctx = useOrgContext();
  const [kind, id] = item;
  if (kind === "member" && id) return <MemberDetail userId={id} />;
  if (kind === "team" && id) return <TeamDetail teamId={id} />;
  return (
    <>
      <ScopeLine scope="organization" />
      {ctx.org?.governance === "personal" ? (
        <p className="sd-note" role="note">
          A personal workspace has you alone: nobody can be invited or join. To work with others,
          turn it into an organization (General › Workspace type) or create a new organization.
        </p>
      ) : null}
      <MembersGroup />
      <TeamsGroup />
      <InvitationsGroup />
    </>
  );
}

function MembersGroup() {
  const ctx = useOrgContext();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<"all" | PreviewRole>("all");
  const all = ctx.scoped.memberships
    .map((m) => ({ m, u: ctx.data.users.find((u) => u.id === m.userId)! }))
    .filter((x) => x.u);
  const rows = all.filter(
    ({ m, u }) =>
      (role === "all" || m.role === role) &&
      (!query || `${u.name} ${u.email}`.toLowerCase().includes(query.toLowerCase())),
  );
  const paged = usePaged(rows);
  return (
    <SettingsGroup
      id="members"
      title="Members"
      description={`${all.length} ${all.length === 1 ? "person" : "people"}. Each has one role in ${ctx.org?.name}.`}
      actions={
        ctx.can("invitations.manage") ? (
          <SettingsLink
            to="people.invitations"
            target="invite-email"
            className="af-btn"
            data-variant="secondary"
          >
            <Mail size={14} aria-hidden="true" /> Invite people
          </SettingsLink>
        ) : undefined
      }
    >
      <div className="sd-toolbar">
        <SearchBox
          label="Search members"
          value={query}
          onChange={setQuery}
          placeholder="Name or email"
        />
        <FilterSelect
          label="Role"
          value={role}
          onChange={setRole}
          options={[
            { value: "all", label: "All roles" },
            ...PREVIEW_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] })),
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <NoResults
          onClear={() => {
            setQuery("");
            setRole("all");
          }}
        />
      ) : (
        <ul className="sd-list">
          {paged.rows.map(({ m, u }) => (
            <li key={u.id} className="sd-list-row" data-link>
              <div className="sd-list-main">
                <Avatar name={u.name} size="sm" />
                <div className="min-w-0">
                  <SettingsLink to={`people/member/${u.id}`} className="sd-row-link">
                    {u.name}
                    {u.id === ctx.data.currentUserId ? " (you)" : ""}
                  </SettingsLink>
                  <p className="sd-row-hint">
                    <span className="break-anywhere">{u.email}</span> ·{" "}
                    {m.lastActiveAt ? (
                      <>
                        active <Time iso={m.lastActiveAt} now={ctx.data.now} />
                      </>
                    ) : (
                      "never signed in"
                    )}
                  </p>
                </div>
              </div>
              <div className="sd-list-actions">
                <Badge tone={m.role === "owner" ? "accent" : "neutral"}>
                  {ROLE_LABELS[m.role]}
                </Badge>
                <ChevronRight size={14} aria-hidden="true" className="subtle" />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager {...paged} label="Members" />
      <details className="sd-details sd-details-block">
        <summary>What each role can do</summary>
        <dl>
          {PREVIEW_ROLES.map((r) => (
            <div key={r}>
              <dt>{ROLE_LABELS[r]}</dt>
              <dd>{ROLE_SUMMARIES[r]}</dd>
            </div>
          ))}
        </dl>
      </details>
    </SettingsGroup>
  );
}

function MemberDetail({ userId }: { userId: string }) {
  const ctx = useOrgContext();
  const store = useStore();
  const nav = useSettingsNav();
  const membership = ctx.scoped.memberships.find((m) => m.userId === userId);
  const user = ctx.data.users.find((u) => u.id === userId);
  const [role, setRole] = useState<PreviewRole | null>(null);
  const [confirmRole, setConfirmRole] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // Granting the owner role needs a recent second factor (S1).
  const stepUp = useStepUp("mfa", "Making someone an owner");
  useUnsavedChanges(role !== null && role !== membership?.role, {
    label: "Member role",
    save: () => {
      if (membership && role) store.changeMemberRole(ctx.org!.id, userId, role);
      setRole(null);
      return true;
    },
    discard: () => setRole(null),
  });
  if (!membership || !user)
    return <NotFoundHere kind="Member" back="people.members" backLabel="People" />;
  const manage = ctx.can("members.manage");
  const self = user.id === ctx.data.currentUserId;
  const lastOwner = membership.role === "owner" && ownerCount(ctx) === 1;
  const editableByRole = ctx.role === "owner" || membership.role !== "owner";
  const next = role ?? membership.role;
  const teams = ctx.scoped.teams.filter((t) => t.memberIds.includes(user.id));
  const blocked = !manage
    ? "Only owners and admins can change roles."
    : !editableByRole
      ? "Only an owner can change another owner's role."
      : lastOwner
        ? "This is the only owner. Make someone else an owner first."
        : null;

  return (
    <>
      <BackLink to="people.members">People</BackLink>
      <div className="sd-detail-head">
        <Avatar name={user.name} />
        <div className="min-w-0">
          <h4 className="sd-detail-title">
            {user.name}
            {self ? " (you)" : ""}
          </h4>
          <p className="sd-row-hint">
            {user.title} · <span className="break-anywhere">{user.email}</span>
          </p>
        </div>
      </div>
      <ScopeLine scope="organization" />
      <SettingsGroup id="membership" title="Membership">
        <Row label="Joined">
          <Time iso={membership.joinedAt} now={ctx.data.now} />
        </Row>
        <Row label="Last active">
          {membership.lastActiveAt ? (
            <Time iso={membership.lastActiveAt} now={ctx.data.now} />
          ) : (
            "Never signed in"
          )}
        </Row>
        <Row label="Time zone">{user.timezone}</Row>
        <Row label="Teams">
          {teams.length
            ? teams.map((t, i) => (
                <span key={t.id}>
                  {i ? ", " : ""}
                  <SettingsLink to={`people/team/${t.id}`}>{t.name}</SettingsLink>
                </span>
              ))
            : "None"}
        </Row>
        <Row
          label="Role"
          labelFor="member-role"
          hint={ROLE_SUMMARIES[next]}
          status={blocked ?? (done ? <span className="tone-success">{done}</span> : null)}
        >
          <select
            id="member-role"
            className="af-select sd-select"
            value={next}
            disabled={!!blocked}
            onChange={(e) => {
              setDone(null);
              setRole(e.target.value as PreviewRole);
            }}
          >
            {(editableByRole ? assignableRoles(ctx) : PREVIEW_ROLES).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="primary"
            disabled={!!blocked || next === membership.role}
            onClick={() => setConfirmRole(true)}
          >
            Save role
          </Button>
        </Row>
        {confirmRole ? (
          <InlineConfirm
            title={`Make ${user.name} ${ROLE_LABELS[next].toLowerCase()}?`}
            confirmLabel="Change role (simulated)"
            onCancel={() => setConfirmRole(false)}
            onConfirm={() => {
              const apply = () => {
                store.changeMemberRole(ctx.org!.id, user.id, next);
                setRole(null);
                setDone(`Role changed to ${ROLE_LABELS[next]}.`);
              };
              setConfirmRole(false);
              if (next === "owner") stepUp.guard(apply);
              else apply();
            }}
          >
            {ROLE_SUMMARIES[next]}{" "}
            {self ? "This is your own role: you may lose access to this section." : null}
          </InlineConfirm>
        ) : null}
        {stepUp.dialog}
      </SettingsGroup>
      {manage && !self && editableByRole && !lastOwner ? (
        <SettingsGroup
          id="remove"
          title="Remove from organization"
          description="They lose access at once. Their past work, reviews and evidence records stay."
        >
          {confirmRemove ? (
            <InlineConfirm
              title={`Remove ${user.name}?`}
              confirmLabel="Remove (simulated)"
              danger
              onCancel={() => setConfirmRemove(false)}
              onConfirm={() => {
                store.removeMember(ctx.org!.id, user.id);
                nav.open("people.members");
              }}
            >
              {user.name} is removed from {ctx.org?.name} and from its teams.
            </InlineConfirm>
          ) : (
            <div>
              <Button variant="danger" size="sm" onClick={() => setConfirmRemove(true)}>
                <UserMinus size={14} aria-hidden="true" /> Remove {user.name.split(" ")[0]}
              </Button>
            </div>
          )}
        </SettingsGroup>
      ) : null}
    </>
  );
}

function TeamsGroup() {
  const ctx = useOrgContext();
  const store = useStore();
  const nav = useSettingsNav();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | undefined>();
  const all = ctx.scoped.teams;
  const manage = ctx.can("teams.manage");
  const reset = () => {
    setCreating(false);
    setName("");
    setDescription("");
    setError(undefined);
  };
  function create(): boolean {
    const n = name.trim();
    if (n.length < 2 || n.length > 40) setError("A team name is 2 to 40 characters.");
    else if (all.some((t) => t.name.toLowerCase() === n.toLowerCase()))
      setError("A team with this name already exists.");
    else {
      const id = store.createTeam(ctx.org!.id, n, description.trim());
      release();
      reset();
      nav.open(`people/team/${id}`);
      return true;
    }
    queueMicrotask(() => document.getElementById("team-name")?.focus());
    return false;
  }
  const release = useUnsavedChanges(creating && (name !== "" || description !== ""), {
    label: "New team",
    save: create,
    discard: reset,
  });

  return (
    <SettingsGroup
      id="teams"
      title="Teams"
      description="Groups of members, used for review assignment and notifications."
      actions={
        manage && !creating ? (
          <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden="true" /> New team
          </Button>
        ) : undefined
      }
    >
      {creating ? (
        <form
          className="sd-inline-form"
          noValidate
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create();
          }}
        >
          <div className="sd-fields">
            <TextField
              id="team-name"
              label="Name"
              value={name}
              error={error}
              autoComplete="off"
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(undefined);
              }}
            />
            <TextField
              id="team-description"
              label="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="sd-inline-actions">
            <span className="sim-tag">Simulated</span>
            <Button variant="ghost" onClick={reset}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create team
            </Button>
          </div>
        </form>
      ) : null}
      {all.length === 0 ? (
        <p className="sd-empty">
          No teams yet. Teams are optional; create one to route reviews and notifications to a
          group.
        </p>
      ) : (
        <ul className="sd-list">
          {all.map((t) => (
            <li key={t.id} className="sd-list-row" data-link>
              <div className="min-w-0">
                <SettingsLink to={`people/team/${t.id}`} className="sd-row-link">
                  {t.name}
                </SettingsLink>
                <p className="sd-row-hint">
                  <span className="tabular">{t.memberIds.length}</span>{" "}
                  {t.memberIds.length === 1 ? "member" : "members"}
                  {t.description ? ` · ${t.description}` : ""}
                </p>
              </div>
              <ChevronRight size={14} aria-hidden="true" className="subtle" />
            </li>
          ))}
        </ul>
      )}
    </SettingsGroup>
  );
}

function TeamDetail({ teamId }: { teamId: string }) {
  const ctx = useOrgContext();
  const store = useStore();
  const team = ctx.scoped.teams.find((t) => t.id === teamId);
  const [add, setAdd] = useState("");
  if (!team) return <NotFoundHere kind="Team" back="people.teams" backLabel="People" />;
  const manage = ctx.can("teams.manage");
  const members = team.memberIds
    .map((id) => ctx.data.users.find((u) => u.id === id))
    .filter((u) => !!u);
  const candidates = ctx.scoped.memberships.filter((m) => !team.memberIds.includes(m.userId));
  return (
    <>
      <BackLink to="people.teams">People</BackLink>
      <div className="sd-detail-head">
        <div className="min-w-0">
          <h4 className="sd-detail-title">{team.name}</h4>
          {team.description ? <p className="sd-row-hint">{team.description}</p> : null}
        </div>
      </div>
      <ScopeLine scope="organization" />
      <SettingsGroup
        id="team-members"
        title="Members"
        description={`${members.length} ${members.length === 1 ? "person" : "people"}`}
      >
        {members.length === 0 ? (
          <p className="sd-empty">No members yet.</p>
        ) : (
          <ul className="sd-list">
            {members.map((u) => (
              <li key={u!.id} className="sd-list-row">
                <div className="sd-list-main">
                  <Avatar name={u!.name} size="sm" />
                  <SettingsLink to={`people/member/${u!.id}`} className="sd-row-link">
                    {u!.name}
                  </SettingsLink>
                </div>
                {manage ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => store.setTeamMember(team.id, u!.id, false)}
                  >
                    Remove
                    <span className="af-sr-only">
                      {" "}
                      {u!.name} from {team.name}
                    </span>
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {manage ? (
          candidates.length ? (
            <form
              className="sd-inline-form sd-inline-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (add) {
                  store.setTeamMember(team.id, add, true);
                  setAdd("");
                }
              }}
            >
              <SelectField
                id="team-add"
                label="Add a member"
                value={add}
                onChange={(e) => setAdd(e.target.value)}
              >
                <option value="">Choose a person…</option>
                {candidates.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {ctx.userName(m.userId)}
                  </option>
                ))}
              </SelectField>
              <Button type="submit" variant="secondary" disabled={!add}>
                Add to team
              </Button>
            </form>
          ) : (
            <p className="sd-footnote">Every member of the organization is already on this team.</p>
          )
        ) : null}
      </SettingsGroup>
    </>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function InvitationsGroup() {
  const ctx = useOrgContext();
  const store = useStore();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<PreviewRole>("member");
  const [error, setError] = useState<string | undefined>();
  const [sent, setSent] = useState<string | null>(null);
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const [revoke, setRevoke] = useState<string | null>(null);
  const manage = ctx.can("invitations.manage");
  const all = ctx.scoped.invitations;
  const rows = all.filter((i) => status === "all" || i.status === "pending");
  const days = Number((ctx.org && ctx.data.orgSettings[ctx.org.id]?.["invitation.expiry"]) ?? 7);

  function invite(): boolean {
    const v = email.trim().toLowerCase();
    let msg: string | undefined;
    if (!v) msg = "Enter an email address.";
    else if (!EMAIL.test(v)) msg = "Enter an email address like name@example.test.";
    else if (
      ctx.scoped.memberships.some((m) => ctx.data.users.find((u) => u.id === m.userId)?.email === v)
    )
      msg = "This person is already a member.";
    else if (all.some((i) => i.email === v && i.status === "pending"))
      msg = "An invitation to this address is already pending. Resend it instead.";
    if (msg) {
      setError(msg);
      queueMicrotask(() => document.getElementById("invite-email")?.focus());
      return false;
    }
    store.invite(ctx.org!.id, v, role);
    setSent(`Invitation to ${v} recorded. No email is sent from this preview.`);
    setEmail("");
    setError(undefined);
    return true;
  }
  useUnsavedChanges(email.trim() !== "", {
    label: "Invitation",
    save: invite,
    discard: () => {
      setEmail("");
      setError(undefined);
    },
  });

  return (
    <SettingsGroup
      id="invitations"
      title="Invitations"
      description={`Invitations expire after ${days} days unless accepted (General › Organization defaults).`}
    >
      {manage ? (
        <form
          className="sd-inline-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            invite();
          }}
        >
          <div className="sd-fields">
            <TextField
              id="invite-email"
              type="email"
              label="Email address"
              value={email}
              error={error}
              autoComplete="off"
              onChange={(e) => {
                setSent(null);
                setEmail(e.target.value);
                if (error) setError(undefined);
              }}
            />
            <SelectField
              id="invite-role"
              label="Role"
              hint={ROLE_SUMMARIES[role]}
              value={role}
              onChange={(e) => setRole(e.target.value as PreviewRole)}
            >
              {assignableRoles(ctx).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="sd-inline-actions">
            <span className="sd-savebar-status" role="status" aria-live="polite">
              {sent ? <span className="tone-success">{sent}</span> : null}
            </span>
            <span className="sim-tag">No email is sent</span>
            <Button type="submit" variant="primary">
              <Mail size={14} aria-hidden="true" /> Send invitation
            </Button>
          </div>
        </form>
      ) : (
        <p className="sd-readonly">
          Read-only for {ROLE_LABELS[ctx.role]}. Owners and admins invite people.
        </p>
      )}
      <div className="sd-toolbar">
        <FilterSelect
          label="Show"
          value={status}
          onChange={setStatus}
          options={[
            { value: "pending", label: "Pending" },
            { value: "all", label: "All, including past" },
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <p className="sd-empty">
          {all.length ? "No pending invitations." : "No invitations have been sent."}
        </p>
      ) : (
        <ul className="sd-list">
          {rows.map((i) => (
            <li key={i.id} className="sd-list-row">
              <div className="min-w-0">
                <span className="sd-row-label break-anywhere">{i.email}</span>
                <p className="sd-row-hint">
                  {ROLE_LABELS[i.role]} · by {ctx.userName(i.invitedBy)} · sent{" "}
                  <Time iso={i.sentAt} now={ctx.data.now} />
                  {i.status === "pending" ? (
                    <>
                      {" "}
                      · expires <Time iso={i.expiresAt} now={ctx.data.now} />
                    </>
                  ) : null}
                  {i.resentCount ? ` · resent ${i.resentCount}×` : ""}
                </p>
              </div>
              <div className="sd-list-actions">
                <Status value={i.status} />
                {manage && (i.status === "pending" || i.status === "expired") ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => store.resendInvitation(i.id)}
                  >
                    Resend<span className="af-sr-only"> to {i.email}</span>
                  </Button>
                ) : null}
                {manage && i.status === "pending" ? (
                  <Button size="sm" variant="ghost" onClick={() => setRevoke(i.id)}>
                    Revoke<span className="af-sr-only"> invitation to {i.email}</span>
                  </Button>
                ) : null}
              </div>
              {revoke === i.id ? (
                <InlineConfirm
                  title="Revoke this invitation?"
                  confirmLabel="Revoke (simulated)"
                  danger
                  onCancel={() => setRevoke(null)}
                  onConfirm={() => {
                    store.revokeInvitation(i.id);
                    setRevoke(null);
                  }}
                >
                  The link in the email stops working. You can invite the same address again later.
                </InlineConfirm>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SettingsGroup>
  );
}

/* Integrations ------------------------------------------------------------------------------- */

const PROVIDER_NOTES: Record<Integration["provider"], string> = {
  github:
    "Repositories, branches, pull requests and checks through a GitHub App with per-repository permissions.",
  slack: "Approval requests and alerts posted to chosen channels.",
  linear: "Issues as task sources; status updates when a change merges.",
  notion: "Read selected pages as task context.",
};

export function IntegrationsPanel({ item }: { item: readonly string[] }) {
  const ctx = useOrgContext();
  if (item[0]) return <IntegrationDetail id={item[0]} />;
  const all = ctx.scoped.integrations;
  return (
    <>
      <ScopeLine scope="organization" />
      <SettingsGroup
        id="plugins"
        title="Plugins"
        description="Connectors and skills, who may use them, access requests and reviewed actions."
      >
        <p className="sd-row-hint">
          <Link href={ctx.href("plugins")}>Open Plugins</Link>
          <span aria-hidden="true"> · </span>
          <Link href={ctx.href("plugins/manage")}>Manage plugins and policy</Link>
          <span aria-hidden="true"> · </span>
          <Link href={ctx.href("plugins/actions")}>Actions to review</Link>
        </p>
      </SettingsGroup>
      <SettingsGroup
        id="connected"
        title="Services"
        description="Connecting here changes sample data only; no provider is contacted."
      >
        {all.length === 0 ? (
          <p className="sd-empty">
            No integrations. Connect GitHub first; other services are optional.
          </p>
        ) : (
          <ul className="sd-list">
            {all.map((i) => (
              <li key={i.id} className="sd-list-row" data-link>
                <div className="sd-list-main">
                  <Plug size={16} aria-hidden="true" className="subtle flex-none" />
                  <div className="min-w-0">
                    <SettingsLink to={`integrations/${i.id}`} className="sd-row-link">
                      {i.name}
                    </SettingsLink>
                    <p className="sd-row-hint">
                      {PROVIDER_NOTES[i.provider]}{" "}
                      {i.account ? <span className="break-anywhere">· {i.account}</span> : null}
                    </p>
                  </div>
                </div>
                <div className="sd-list-actions">
                  <Status
                    value={i.state}
                    label={i.state === "not_connected" ? "Not connected" : undefined}
                  />
                  <ChevronRight size={14} aria-hidden="true" className="subtle" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </SettingsGroup>
    </>
  );
}

function IntegrationDetail({ id }: { id: string }) {
  const ctx = useOrgContext();
  const store = useStore();
  const integration = ctx.scoped.integrations.find((i) => i.id === id);
  const [confirm, setConfirm] = useState(false);
  if (!integration)
    return <NotFoundHere kind="Integration" back="integrations" backLabel="Integrations" />;
  const manage = ctx.can("integrations.manage");
  const connected = integration.state === "connected";
  const stateLabel =
    integration.state === "error"
      ? "Connection error"
      : connected
        ? "Connected"
        : integration.state === "pending"
          ? "Waiting for approval"
          : "Not connected";
  return (
    <>
      <BackLink to="integrations">Integrations</BackLink>
      <div className="sd-detail-head">
        <Plug size={20} aria-hidden="true" className="subtle" />
        <div className="min-w-0">
          <h4 className="sd-detail-title">{integration.name}</h4>
          <p className="sd-row-hint">{PROVIDER_NOTES[integration.provider]}</p>
        </div>
      </div>
      <ScopeLine scope="organization" />
      <SettingsGroup id="connection" title="Connection">
        <Row
          label="Status"
          hint={integration.detail}
          status={
            !manage
              ? "Only owners and admins can change integrations."
              : "Simulated: no provider is contacted. The real flow opens the provider's own consent page."
          }
        >
          <Status value={integration.state} label={stateLabel} />
          {manage ? (
            connected ? (
              <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>
                Disconnect
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={() => store.setIntegrationState(integration.id, "connected")}
              >
                {integration.state === "error" ? "Reconnect (simulated)" : "Connect (simulated)"}
              </Button>
            )
          ) : null}
        </Row>
        {confirm ? (
          <InlineConfirm
            title={`Disconnect ${integration.name}?`}
            confirmLabel="Disconnect (simulated)"
            danger
            onCancel={() => setConfirm(false)}
            onConfirm={() => {
              store.setIntegrationState(integration.id, "not_connected");
              setConfirm(false);
            }}
          >
            Everything that depends on it stops:{" "}
            {integration.provider === "github"
              ? "agents lose repository access and open tasks stop at their next step."
              : "notifications and links to it stop."}
          </InlineConfirm>
        ) : null}
        <Row label="Account">{integration.account ?? "None"}</Row>
        <Row label="Permissions requested">
          {integration.scopes.length ? (
            <ul className="sd-chips">
              {integration.scopes.map((s) => (
                <li key={s} className="af-mono">
                  {s}
                </li>
              ))}
            </ul>
          ) : (
            "None"
          )}
        </Row>
        <Row label="Connected">
          {integration.connectedAt ? (
            <>
              <Time iso={integration.connectedAt} now={ctx.data.now} /> by{" "}
              {ctx.userName(integration.connectedBy)}
            </>
          ) : (
            "Never"
          )}
        </Row>
      </SettingsGroup>
    </>
  );
}
