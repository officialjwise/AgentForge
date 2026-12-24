"use client";

import { Building2, ChevronRight, UserMinus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Avatar, Badge, Button } from "@agentforge/ui/react";
import { apiClient } from "@/api/client";
import {
  changeMemberRole,
  getMember,
  listMembers,
  memberName,
  removeMember,
  MEMBER_QUERY_MAX,
  type Member,
} from "@/api/members";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { Row, SettingsGroup } from "@/components/settings/layout";
import { BackLink, SettingsLink } from "@/components/settings/links";
import { useSettingsNav, useUnsavedChanges } from "@/components/settings/settings-context";
import { FilterSelect, NoResults, SearchBox } from "@/components/workspace/controls";
import { allows } from "@/lib/live-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import { ORG_ROLE_SUMMARIES } from "@/lib/role-summaries";
import { ORG_ROLES, ORG_ROLE_LABELS, type OrgRole } from "@/lib/roles";
import { useLiveOrganization } from "./organization";
import { Loading, LiveProblem, useNow, useRead } from "./shared";

/** How long typing pauses before the search goes to the API. Enter searches at once. */
export const MEMBER_SEARCH_DELAY_MS = 300;

/**
 * People in the live app: the organization's members, and one member's role and removal. Teams and
 * invitations are planned here. What the person may do comes from the membership's `permissions`;
 * the API refuses anything else and says why.
 */
export function LivePeoplePanel({ item }: { item: readonly string[] }) {
  const org = useLiveOrganization();
  const [kind, id] = item;
  if (kind === "member" && id) return <MemberDetail userId={id} />;
  return (
    <>
      <OrganizationScopeLine />
      {org.governance === "personal" ? (
        <p className="sd-note" role="note">
          A personal workspace has you alone: nobody can be invited or join. To work with others,
          create an organization.
        </p>
      ) : null}
      <MembersGroup />
      {/* A personal workspace has nobody else to group or invite, so it shows neither. */}
      {org.governance === "personal" ? null : (
        <>
          <SettingsGroup id="teams" title="Teams">
            <Alert tone="info" title="Planned">
              Teams group members for projects and reviews. They give no rights of their own.
            </Alert>
          </SettingsGroup>
          <SettingsGroup id="invitations" title="Invitations">
            <Alert tone="info" title="Planned">
              Inviting people by email, and resending or withdrawing an invitation, open here next.
            </Alert>
          </SettingsGroup>
        </>
      )}
    </>
  );
}

function OrganizationScopeLine() {
  const org = useLiveOrganization();
  return (
    <p className="sd-scope" data-scope="organization">
      <Building2 size={14} aria-hidden="true" /> Applies to everyone in{" "}
      <strong className="font-medium">{org.name}</strong> · you are {ORG_ROLE_LABELS[org.role]}
    </p>
  );
}

type RoleFilter = "all" | OrgRole;

function MembersGroup() {
  const org = useLiveOrganization();
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const onQuery = (value: string) => {
    setQuery(value);
    stopTimer();
    timer.current = setTimeout(() => setApplied(value.trim()), MEMBER_SEARCH_DELAY_MS);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    stopTimer();
    setApplied(query.trim());
  };
  const clear = () => {
    stopTimer();
    setQuery("");
    setApplied("");
    setRole("all");
  };
  return (
    <SettingsGroup
      id="members"
      title="Members"
      description={`Each person has one role in ${org.name}.`}
    >
      <form className="sd-toolbar" role="search" aria-label="Members" onSubmit={onSubmit}>
        <SearchBox
          label="Search members"
          value={query}
          onChange={(v) => onQuery(v.slice(0, MEMBER_QUERY_MAX))}
          placeholder="Name or email"
        />
        <FilterSelect
          label="Role"
          value={role}
          onChange={setRole}
          options={[
            { value: "all", label: "All roles" },
            ...ORG_ROLES.map((r) => ({ value: r, label: ORG_ROLE_LABELS[r] })),
          ]}
        />
      </form>
      <MembersList
        key={`${applied}\u0000${role}`}
        orgId={org.id}
        q={applied}
        role={role === "all" ? null : role}
        onClear={clear}
      />
      <details className="sd-details sd-details-block">
        <summary>What each role can do</summary>
        <dl>
          {ORG_ROLES.map((r) => (
            <div key={r}>
              <dt>{ORG_ROLE_LABELS[r]}</dt>
              <dd>{ORG_ROLE_SUMMARIES[r]}</dd>
            </div>
          ))}
        </dl>
      </details>
    </SettingsGroup>
  );
}

/** Rows not already shown, so a page that shifted while reading does not repeat anybody. */
export function appendMembers(shown: readonly Member[], next: readonly Member[]): Member[] {
  const seen = new Set(shown.map((m) => m.user_id));
  return [...shown, ...next.filter((m) => !seen.has(m.user_id))];
}

function MembersList({
  orgId,
  q,
  role,
  onClear,
}: {
  orgId: string;
  q: string;
  role: OrgRole | null;
  onClear: () => void;
}) {
  const [first, reload] = useRead(() => listMembers(apiClient(), orgId, { q, role }));
  const [more, setMore] = useState<{ rows: Member[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreProblem, setMoreProblem] = useState<Problem | null>(null);
  const now = useNow();
  if (first.state === "loading") return <Loading what="members" />;
  if (first.state === "failed")
    return <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />;
  const rows = more ? more.rows : first.data.data;
  const cursor = more ? more.cursor : first.data.nextCursor;
  const showMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreProblem(null);
    const result = await listMembers(apiClient(), orgId, { q, role, cursor });
    setLoadingMore(false);
    if (result.ok)
      setMore({ rows: appendMembers(rows, result.data.data), cursor: result.data.nextCursor });
    else setMoreProblem(result.problem);
  };
  if (rows.length === 0)
    return q || role ? (
      <NoResults onClear={onClear} />
    ) : (
      <p className="sd-empty" role="status">
        No members to show.
      </p>
    );
  return (
    <>
      <ul className="sd-list">
        {rows.map((m) => (
          <li key={m.user_id} className="sd-list-row" data-link>
            <div className="sd-list-main">
              <Avatar name={memberName(m)} size="sm" />
              <div className="min-w-0">
                <SettingsLink to={`people/member/${m.user_id}`} className="sd-row-link">
                  {memberName(m)}
                  {m.is_you ? " (you)" : ""}
                </SettingsLink>
                <p className="sd-row-hint">
                  {m.email && m.name ? (
                    <>
                      <span className="break-anywhere">{m.email}</span> ·{" "}
                    </>
                  ) : null}
                  joined <Time iso={m.joined_at} now={now} />
                </p>
              </div>
            </div>
            <div className="sd-list-actions">
              <Badge tone={m.role === "org_owner" ? "accent" : "neutral"}>
                {ORG_ROLE_LABELS[m.role]}
              </Badge>
              <ChevronRight size={14} aria-hidden="true" className="subtle" />
            </div>
          </li>
        ))}
      </ul>
      {moreProblem ? <LiveProblem problem={moreProblem} onRetry={() => void showMore()} /> : null}
      {cursor ? (
        <Button size="sm" variant="ghost" disabled={loadingMore} onClick={() => void showMore()}>
          {loadingMore ? "Loading…" : "Show more members"}
        </Button>
      ) : null}
    </>
  );
}

function MemberDetail({ userId }: { userId: string }) {
  const org = useLiveOrganization();
  const [read, reload] = useRead(() => getMember(apiClient(), org.id, userId));
  if (read.state === "loading")
    return (
      <>
        <BackLink to="people.members">People</BackLink>
        <Loading what="the member" />
      </>
    );
  if (read.state === "failed") {
    const gone = describeProblem(read.problem).state === "not_found";
    return (
      <>
        <BackLink to="people.members">People</BackLink>
        {gone ? (
          <div className="sd-denied" role="status">
            <p className="sd-row-label">Member not found</p>
            <p className="sd-row-hint">
              They may have left or been removed. The list of members is current.
            </p>
          </div>
        ) : (
          <LiveProblem problem={read.problem} retryAfter={read.retryAfter} onRetry={reload} />
        )}
      </>
    );
  }
  return <MemberView key={read.data.revision} member={read.data} onReload={reload} />;
}

/** Why the role can't be changed from here, or null when it can (the API still decides). */
export function roleBlocked(member: Pick<Member, "is_you">, canManage: boolean): string | null {
  if (member.is_you) return "You can’t change your own role. Another owner or admin can.";
  if (!canManage) return "Your role can’t change other people’s roles.";
  return null;
}

function MemberView({ member: read, onReload }: { member: Member; onReload: () => void }) {
  const org = useLiveOrganization();
  const nav = useSettingsNav();
  const now = useNow();
  const [member, setMember] = useState(read);
  const [role, setRole] = useState<OrgRole>(read.role);
  const [confirmRole, setConfirmRole] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState<"role" | "remove" | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const manage = allows(org, "member.manage");
  const blocked = roleBlocked(member, manage);
  const name = memberName(member);
  const dirty = !blocked && role !== member.role;

  async function saveRole(): Promise<boolean> {
    setBusy("role");
    setProblem(null);
    setDone(null);
    const result = await changeMemberRole(apiClient(), org.id, member, role);
    setBusy(null);
    if (result.ok) {
      setMember(result.data);
      setRole(result.data.role);
      setDone(`Role changed to ${ORG_ROLE_LABELS[result.data.role]}.`);
      return true;
    }
    setProblem(result.problem);
    return false;
  }
  const release = useUnsavedChanges(dirty, {
    label: "Member role",
    save: saveRole,
    discard: () => {
      setRole(member.role);
      setProblem(null);
    },
  });
  async function remove() {
    setConfirmRemove(false);
    setBusy("remove");
    setProblem(null);
    const result = await removeMember(apiClient(), org.id, member.user_id);
    setBusy(null);
    if (result.ok) {
      release();
      nav.open("people.members");
    } else setProblem(result.problem);
  }
  const stale = problem !== null && describeProblem(problem).state === "reload";

  return (
    <>
      <BackLink to="people.members">People</BackLink>
      <div className="sd-detail-head">
        <Avatar name={name} />
        <div className="min-w-0">
          <h4 className="sd-detail-title">
            {name}
            {member.is_you ? " (you)" : ""}
          </h4>
          {member.email && member.name ? (
            <p className="sd-row-hint">
              <span className="break-anywhere">{member.email}</span>
            </p>
          ) : null}
        </div>
      </div>
      <OrganizationScopeLine />
      {problem ? (
        stale ? (
          <Alert tone="warning" title="This member changed elsewhere">
            Reload to see their current role, then choose again.{" "}
            <Button size="sm" variant="secondary" onClick={onReload}>
              Reload
            </Button>
          </Alert>
        ) : (
          <LiveProblem problem={problem} />
        )
      ) : null}
      <SettingsGroup id="membership" title="Membership">
        <Row label="Joined">
          <Time iso={member.joined_at} now={now} />
        </Row>
        <Row label="Teams">
          {member.teams.length ? member.teams.map((t) => t.name).join(", ") : "None"}
        </Row>
        <Row
          label="Role"
          labelFor="member-role"
          hint={ORG_ROLE_SUMMARIES[role]}
          status={blocked ?? (done ? <span className="tone-success">{done}</span> : null)}
        >
          <select
            id="member-role"
            className="af-select sd-select"
            value={role}
            disabled={!!blocked || busy !== null}
            onChange={(e) => {
              setDone(null);
              setRole(e.target.value as OrgRole);
            }}
          >
            {ORG_ROLES.map((r) => (
              <option key={r} value={r}>
                {ORG_ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="primary"
            disabled={!dirty || busy !== null}
            onClick={() => setConfirmRole(true)}
          >
            {busy === "role" ? "Saving…" : "Save role"}
          </Button>
        </Row>
        {confirmRole ? (
          <InlineConfirm
            title={`Make ${name} ${ORG_ROLE_LABELS[role].toLowerCase()}?`}
            confirmLabel="Change role"
            onCancel={() => setConfirmRole(false)}
            onConfirm={() => {
              setConfirmRole(false);
              void saveRole();
            }}
          >
            {ORG_ROLE_SUMMARIES[role]} Giving an owner, admin, security or billing role may ask you
            to confirm with a second factor first.
          </InlineConfirm>
        ) : null}
      </SettingsGroup>
      {member.is_you ? (
        <p className="sd-note" role="note">
          To leave {org.name}, use{" "}
          <SettingsLink to="account.organizations">Account › Organizations</SettingsLink>.
        </p>
      ) : manage ? (
        <SettingsGroup
          id="remove"
          title="Remove from organization"
          description="They lose access at once, and their team, project and case roles end."
        >
          {confirmRemove ? (
            <InlineConfirm
              title={`Remove ${name}?`}
              confirmLabel="Remove"
              danger
              onCancel={() => setConfirmRemove(false)}
              onConfirm={() => void remove()}
            >
              {name} is removed from {org.name} and from its teams. Invitations they sent are
              withdrawn.
            </InlineConfirm>
          ) : (
            <div>
              <Button
                variant="danger"
                size="sm"
                disabled={busy !== null}
                onClick={() => setConfirmRemove(true)}
              >
                <UserMinus size={14} aria-hidden="true" />{" "}
                {busy === "remove" ? "Removing…" : `Remove ${name}`}
              </Button>
            </div>
          )}
        </SettingsGroup>
      ) : null}
    </>
  );
}
