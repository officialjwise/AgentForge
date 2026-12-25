"use client";

import { ChevronRight, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Avatar, Button, SelectField, TextField } from "@agentforge/ui/react";
import { apiClient, newIdempotencyKey } from "@/api/client";
import { memberName } from "@/api/members";
import {
  addTeamMember,
  createTeam,
  getTeam,
  listTeamMembers,
  listTeams,
  readCandidates,
  removeTeamMember,
  teamBody,
  validateTeam,
  type Team,
  type TeamErrors,
  type TeamMember,
} from "@/api/teams";
import { SettingsGroup } from "@/components/settings/layout";
import { BackLink, SettingsLink } from "@/components/settings/links";
import { useSettingsNav, useUnsavedChanges } from "@/components/settings/settings-context";
import { allows } from "@/lib/live-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import { useLiveOrganization } from "./organization";
import { Loading, LiveProblem, useRead } from "./shared";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A 409 on creating a team: the name is taken. 422 errors map to their fields. */
export function teamFieldErrors(problem: Problem): TeamErrors {
  const view = describeProblem(problem);
  if (problem.status === 409 && problem.code === "resource.conflict")
    return { name: "A team with this name already exists." };
  const out: TeamErrors = {};
  for (const f of view.fields) {
    if (f.pointer === "/name") out.name = "This name can’t be accepted.";
    if (f.pointer === "/description") out.description = "This description can’t be accepted.";
  }
  return out;
}

/**
 * People › Teams in the live app. Reading needs `team.read`, creating and changing a team's members
 * `team.manage`. A team gives no rights; renaming and deleting a team are not offered here yet.
 */
export function LiveTeamsGroup() {
  const org = useLiveOrganization();
  const manage = allows(org, "team.manage");
  const [creating, setCreating] = useState(false);
  if (!allows(org, "team.read"))
    return (
      <SettingsGroup id="teams" title="Teams">
        <p className="sd-readonly">Your role doesn’t include teams.</p>
      </SettingsGroup>
    );
  return (
    <SettingsGroup
      id="teams"
      title="Teams"
      description="Groups of members. A team gives no rights of its own."
      actions={
        manage && !creating ? (
          <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden="true" /> New team
          </Button>
        ) : undefined
      }
    >
      {creating ? <NewTeamForm onDone={() => setCreating(false)} /> : null}
      <TeamsList />
    </SettingsGroup>
  );
}

function NewTeamForm({ onDone }: { onDone: () => void }) {
  const org = useLiveOrganization();
  const nav = useSettingsNav();
  const [draft, setDraft] = useState({ name: "", description: "" });
  const [errors, setErrors] = useState<TeamErrors>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);

  async function create(): Promise<boolean> {
    const errs = validateTeam(draft);
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      queueMicrotask(() => document.getElementById(`team-${first}`)?.focus());
      return false;
    }
    const body = teamBody(draft);
    const signature = JSON.stringify(body);
    const key = attempt?.body === signature ? attempt.key : newIdempotencyKey();
    setAttempt({ body: signature, key });
    setBusy(true);
    setProblem(null);
    const result = await createTeam(apiClient(), org.id, body, key);
    setBusy(false);
    if (result.ok) {
      release();
      onDone();
      nav.open(`people/team/${result.data.id}`);
      return true;
    }
    if (!result.problem.retryable) setAttempt(null);
    const fields = teamFieldErrors(result.problem);
    if (Object.keys(fields).length) setErrors(fields);
    else setProblem(result.problem);
    return false;
  }
  const discard = () => {
    setDraft({ name: "", description: "" });
    setErrors({});
    setProblem(null);
    onDone();
  };
  const release = useUnsavedChanges(draft.name !== "" || draft.description !== "", {
    label: "New team",
    save: create,
    discard,
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void create();
  };
  return (
    <form className="sd-inline-form" noValidate onSubmit={onSubmit}>
      <div className="sd-fields">
        <TextField
          id="team-name"
          label="Name"
          value={draft.name}
          error={errors.name}
          autoComplete="off"
          onChange={(e) => {
            setDraft({ ...draft, name: e.target.value });
            if (errors.name) setErrors({ ...errors, name: undefined });
          }}
        />
        <TextField
          id="team-description"
          label="Description (optional)"
          value={draft.description}
          error={errors.description}
          onChange={(e) => {
            setDraft({ ...draft, description: e.target.value });
            if (errors.description) setErrors({ ...errors, description: undefined });
          }}
        />
      </div>
      {problem ? <LiveProblem problem={problem} /> : null}
      <div className="sd-inline-actions">
        <Button variant="ghost" onClick={discard} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Creating…" : "Create team"}
        </Button>
      </div>
    </form>
  );
}

function TeamsList() {
  const org = useLiveOrganization();
  const [first, reload] = useRead(() => listTeams(apiClient(), org.id));
  const [more, setMore] = useState<{ rows: Team[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreProblem, setMoreProblem] = useState<Problem | null>(null);
  if (first.state === "loading") return <Loading what="teams" />;
  if (first.state === "failed")
    return <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />;
  const rows = more ? more.rows : first.data.data;
  const cursor = more ? more.cursor : first.data.nextCursor;
  const showMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreProblem(null);
    const result = await listTeams(apiClient(), org.id, cursor);
    setLoadingMore(false);
    if (result.ok) {
      const seen = new Set(rows.map((t) => t.id));
      setMore({
        rows: [...rows, ...result.data.data.filter((t) => !seen.has(t.id))],
        cursor: result.data.nextCursor,
      });
    } else setMoreProblem(result.problem);
  };
  if (rows.length === 0)
    return (
      <p className="sd-empty" role="status">
        No teams yet. Teams are optional.
      </p>
    );
  return (
    <>
      <ul className="sd-list">
        {rows.map((t) => (
          <li key={t.id} className="sd-list-row" data-link>
            <div className="min-w-0">
              <SettingsLink to={`people/team/${t.id}`} className="sd-row-link">
                {t.name}
              </SettingsLink>
              <p className="sd-row-hint">
                <span className="tabular">{plural(t.member_count, "member", "members")}</span>
                {t.description ? ` · ${t.description}` : ""}
              </p>
            </div>
            <ChevronRight size={14} aria-hidden="true" className="subtle" />
          </li>
        ))}
      </ul>
      {moreProblem ? <LiveProblem problem={moreProblem} onRetry={() => void showMore()} /> : null}
      {cursor ? (
        <Button size="sm" variant="ghost" disabled={loadingMore} onClick={() => void showMore()}>
          {loadingMore ? "Loading…" : "Show more teams"}
        </Button>
      ) : null}
    </>
  );
}

/** One team: its members, and for `team.manage` adding and removing them. */
export function LiveTeamDetail({ teamId }: { teamId: string }) {
  const org = useLiveOrganization();
  const [read, reload] = useRead(() => getTeam(apiClient(), org.id, teamId));
  if (read.state === "loading")
    return (
      <>
        <BackLink to="people.teams">People</BackLink>
        <Loading what="the team" />
      </>
    );
  if (read.state === "failed")
    return (
      <>
        <BackLink to="people.teams">People</BackLink>
        {describeProblem(read.problem).state === "not_found" ? (
          <div className="sd-denied" role="status">
            <p className="sd-row-label">Team not found</p>
            <p className="sd-row-hint">It may have been deleted. The list of teams is current.</p>
          </div>
        ) : (
          <LiveProblem problem={read.problem} retryAfter={read.retryAfter} onRetry={reload} />
        )}
      </>
    );
  const team = read.data;
  return (
    <>
      <BackLink to="people.teams">People</BackLink>
      <div className="sd-detail-head">
        <div className="min-w-0">
          <h4 className="sd-detail-title">{team.name}</h4>
          {team.description ? (
            <p className="sd-row-hint whitespace-pre-line">{team.description}</p>
          ) : null}
        </div>
      </div>
      <TeamMembers team={team} />
    </>
  );
}

function TeamMembers({ team }: { team: Team }) {
  const org = useLiveOrganization();
  const manage = allows(org, "team.manage");
  const [first, reload] = useRead(() => listTeamMembers(apiClient(), org.id, team.id));
  const [rows, setRows] = useState<TeamMember[] | null>(null);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  if (first.state === "loading") return <Loading what="the team’s members" />;
  if (first.state === "failed")
    return <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />;
  const shown = rows ?? first.data.data;
  const next = cursor === undefined ? first.data.nextCursor : cursor;

  const showMore = async () => {
    if (!next) return;
    setBusy("more");
    setProblem(null);
    const result = await listTeamMembers(apiClient(), org.id, team.id, next);
    setBusy(null);
    if (result.ok) {
      const seen = new Set(shown.map((m) => m.user_id));
      setRows([...shown, ...result.data.data.filter((m) => !seen.has(m.user_id))]);
      setCursor(result.data.nextCursor);
    } else setProblem(result.problem);
  };
  const remove = async (m: TeamMember) => {
    setBusy(m.user_id);
    setProblem(null);
    const result = await removeTeamMember(apiClient(), org.id, team.id, m.user_id);
    setBusy(null);
    if (result.ok) setRows(shown.filter((x) => x.user_id !== m.user_id));
    else setProblem(result.problem);
  };

  return (
    <SettingsGroup id="team-members" title="Members">
      {problem ? <LiveProblem problem={problem} /> : null}
      {shown.length === 0 ? (
        <p className="sd-empty" role="status">
          No members yet.
        </p>
      ) : (
        <ul className="sd-list">
          {shown.map((m) => (
            <li key={m.user_id} className="sd-list-row">
              <div className="sd-list-main">
                <Avatar name={memberName(m)} size="sm" />
                <SettingsLink to={`people/member/${m.user_id}`} className="sd-row-link">
                  {memberName(m)}
                </SettingsLink>
              </div>
              {manage ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => void remove(m)}
                >
                  {busy === m.user_id ? "Removing…" : "Remove"}
                  <span className="af-sr-only">
                    {" "}
                    {memberName(m)} from {team.name}
                  </span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {next ? (
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void showMore()}>
          {busy === "more" ? "Loading…" : "Show more members"}
        </Button>
      ) : null}
      {manage ? (
        <AddTeamMember
          team={team}
          already={new Set(shown.map((m) => m.user_id))}
          onAdded={() => {
            setRows(null);
            setCursor(undefined);
            reload();
          }}
        />
      ) : null}
    </SettingsGroup>
  );
}

function AddTeamMember({
  team,
  already,
  onAdded,
}: {
  team: Team;
  /** Members shown on the team; adding one again would change nothing (the API's PUT). */
  already: ReadonlySet<string>;
  onAdded: () => void;
}) {
  const org = useLiveOrganization();
  const [candidates, reload] = useRead(() => readCandidates(apiClient(), org.id));
  const [add, setAdd] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  if (candidates.state === "loading") return <Loading what="the organization’s members" />;
  if (candidates.state === "failed")
    return (
      <LiveProblem
        problem={candidates.problem}
        retryAfter={candidates.retryAfter}
        onRetry={reload}
      />
    );
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!add) return;
    setBusy(true);
    setProblem(null);
    const result = await addTeamMember(apiClient(), org.id, team.id, add);
    setBusy(false);
    if (result.ok) {
      setAdd("");
      onAdded();
    } else setProblem(result.problem);
  };
  const { complete } = candidates.data;
  const members = candidates.data.members.filter((m) => !already.has(m.user_id));
  if (members.length === 0 && complete)
    return <p className="sd-footnote">Every member of {org.name} is already on this team.</p>;
  return (
    <form className="sd-inline-form sd-inline-row" onSubmit={(e) => void onSubmit(e)}>
      <SelectField
        id="team-add"
        label="Add a member"
        value={add}
        hint={
          complete
            ? undefined
            : `Lists the first ${candidates.data.members.length} members of ${org.name}.`
        }
        onChange={(e) => setAdd(e.target.value)}
      >
        <option value="">Choose a person…</option>
        {members.map((m) => (
          <option key={m.user_id} value={m.user_id}>
            {memberName(m)}
            {m.email && m.name ? ` (${m.email})` : ""}
          </option>
        ))}
      </SelectField>
      <Button type="submit" variant="secondary" disabled={!add || busy}>
        {busy ? "Adding…" : "Add to team"}
      </Button>
      {problem ? <LiveProblem problem={problem} /> : null}
    </form>
  );
}
