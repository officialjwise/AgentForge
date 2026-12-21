"use client";

import { LockKeyhole, MailPlus } from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  DataTable,
  Dialog,
  Panel,
  PanelBody,
  PanelHeader,
  SelectField,
  TextField,
  type BadgeTone,
} from "@agentforge/ui/react";
import type { FixtureInvitation, FixtureMember, MemberRole } from "@/fixtures/workspace";
import { formatDate, formatRelative } from "@/lib/format";
import type { FixtureRole } from "@/lib/preview";

const roleTone: Record<MemberRole, BadgeTone> = { owner: "accent", admin: "info", member: "neutral" };

/** What each role may do here. The server enforces this; the screen only reflects it. */
function can(role: FixtureRole) {
  return { invite: role !== "member", changeRole: role === "owner", viewInvitations: role !== "member" };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function MembersScreen({
  members,
  invitations,
  role,
  now,
}: {
  members: readonly FixtureMember[];
  invitations: readonly FixtureInvitation[];
  role: FixtureRole;
  now: string;
}) {
  const allowed = can(role);
  const [target, setTarget] = useState<FixtureMember | null>(null);
  const [nextRole, setNextRole] = useState<MemberRole>("member");
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<MemberRole>("member");
  const [inviteError, setInviteError] = useState<string | undefined>();
  const [inviteNote, setInviteNote] = useState(false);
  const [roleNote, setRoleNote] = useState(false);

  function submitInvite(event: React.FormEvent) {
    event.preventDefault();
    if (!EMAIL.test(email.trim())) {
      setInviteError("Enter a valid email address.");
      setInviteNote(false);
      return;
    }
    if (members.some((m) => m.email === email.trim().toLowerCase()) || invitations.some((i) => i.email === email.trim().toLowerCase())) {
      setInviteError("This person is already a member or has a pending invitation.");
      setInviteNote(false);
      return;
    }
    setInviteError(undefined);
    setInviteNote(true);
  }

  return (
    <div className="stack">
      <Panel aria-labelledby="members-heading">
        <PanelHeader
          id="members-heading"
          title="Members"
          description={`${members.length} ${members.length === 1 ? "person" : "people"} in this organization.`}
        />
        <div style={{ padding: "0 var(--af-panel-padding) var(--af-panel-padding)" }}>
          <DataTable caption="Organization members">
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Role</th>
                <th scope="col">Joined</th>
                <th scope="col">Last active</th>
                <th scope="col">
                  <span className="af-sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id}>
                  <th scope="row" style={{ maxWidth: "22rem", fontWeight: 500 }}>
                    <span className="flex items-center gap-3">
                      <Avatar name={member.name} />
                      <span className="min-w-0">
                        <span className="af-truncate" title={member.name}>
                          {member.name}
                        </span>
                        <span className="af-truncate muted" style={{ fontWeight: 400, fontSize: "0.75rem" }} title={member.email}>
                          {member.email}
                        </span>
                      </span>
                    </span>
                  </th>
                  <td>
                    <Badge tone={roleTone[member.role]}>{member.role}</Badge>
                  </td>
                  <td className="muted" style={{ whiteSpace: "nowrap" }}>
                    {formatDate(member.joinedAt)}
                  </td>
                  <td className="muted" style={{ whiteSpace: "nowrap" }}>
                    {member.lastActiveAt ? formatRelative(member.lastActiveAt, now) : "Never"}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {member.role === "owner" ? (
                      <span className="subtle text-xs">Owner</span>
                    ) : allowed.changeRole ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Change role of ${member.name}`}
                        onClick={() => {
                          setTarget(member);
                          setNextRole(member.role === "admin" ? "member" : "admin");
                          setRoleNote(false);
                        }}
                      >
                        Change role
                      </Button>
                    ) : (
                      <span className="subtle inline-flex items-center gap-1 text-xs">
                        <LockKeyhole size={12} aria-hidden="true" />
                        Owner only
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      </Panel>

      <div className="split" style={{ gridTemplateColumns: undefined }}>
        <Panel aria-labelledby="invite-heading" id="invite">
          <PanelHeader
            id="invite-heading"
            title="Invite a member"
            description="They receive a link by email and join with the role you choose."
          />
          <PanelBody>
            {allowed.invite ? (
              <form onSubmit={submitInvite} noValidate className="stack" style={{ gap: "1rem" }}>
                <div className="form-grid" data-cols="2">
                  <TextField
                    label="Email address"
                    type="email"
                    autoComplete="off"
                    value={email}
                    error={inviteError}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      setInviteError(undefined);
                      setInviteNote(false);
                    }}
                  />
                  <SelectField
                    label="Role"
                    value={inviteRole}
                    onChange={(event) => setInviteRole(event.target.value as MemberRole)}
                  >
                    <option value="member">Member</option>
                    {role === "owner" ? <option value="admin">Admin</option> : null}
                  </SelectField>
                </div>
                {inviteNote ? (
                  <Alert tone="info" title="No invitation was sent">
                    This preview has no backend. With the 3B identity service, this sends an email and
                    lists the invitation as pending.
                  </Alert>
                ) : null}
                <div>
                  <Button type="submit" variant="primary">
                    <MailPlus size={15} aria-hidden="true" />
                    Send invitation
                  </Button>
                </div>
              </form>
            ) : (
              <Alert tone="warning" title="You cannot invite members">
                Your role is <strong>{role}</strong>. Only organization admins and owners can invite
                people. Ask an admin, or switch the preview role to see this view as one.
              </Alert>
            )}
          </PanelBody>
        </Panel>

        {allowed.viewInvitations ? (
          <Panel aria-labelledby="pending-heading" style={{ marginTop: "var(--af-stack-gap)" }}>
            <PanelHeader
              id="pending-heading"
              title="Pending invitations"
              description="Not yet accepted."
              actions={<Badge tone="info">{invitations.length}</Badge>}
            />
            {invitations.length === 0 ? (
              <PanelBody>
                <p className="muted" style={{ margin: 0 }}>
                  No pending invitations.
                </p>
              </PanelBody>
            ) : (
              <ul className="row-list">
                {invitations.map((invitation) => (
                  <li key={invitation.id} className="row-link" style={{ alignItems: "flex-start", cursor: "default" }}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{invitation.email}</span>
                      <span className="muted block text-xs">
                        {invitation.role} · invited by {invitation.invitedBy} · expires {formatDate(invitation.expiresAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : null}
      </div>

      <Dialog
        open={target !== null}
        onClose={() => setTarget(null)}
        titleId="role-title"
        actions={
          <>
            <Button variant="ghost" onClick={() => setTarget(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setRoleNote(true)} disabled={roleNote || nextRole === target?.role}>
              Confirm change
            </Button>
          </>
        }
      >
        {target ? (
          <div className="stack" style={{ gap: "1rem" }}>
            <div>
              <h2 id="role-title" className="af-panel-title">
                Change role of {target.name}
              </h2>
              <p className="af-panel-description">Check the impact before you confirm.</p>
            </div>
            <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "0.25rem 1rem", margin: 0 }}>
              <dt className="muted">Scope</dt>
              <dd style={{ margin: 0 }}>Northwind Labs (organization)</dd>
              <dt className="muted">Current role</dt>
              <dd style={{ margin: 0 }}>{target.role}</dd>
              <dt className="muted">New role</dt>
              <dd style={{ margin: 0 }}>{nextRole}</dd>
            </dl>
            <SelectField
              label="New role"
              value={nextRole}
              onChange={(event) => {
                setNextRole(event.target.value as MemberRole);
                setRoleNote(false);
              }}
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </SelectField>
            <Alert tone="warning" title="Impact">
              {nextRole === "admin"
                ? "Admins can invite members and change organization settings."
                : "Members lose the ability to invite people and change organization settings."}
            </Alert>
            {roleNote ? (
              <Alert tone="info" title="No role was changed">
                This is an isolated fixture preview. The real change goes through the authorized API
                and is recorded with your reason.
              </Alert>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
