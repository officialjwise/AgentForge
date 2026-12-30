"use client";

import { SearchX } from "lucide-react";
import Link from "next/link";
import {
  Badge,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  buttonProps,
} from "@agentforge/ui/react";
import { getStaffMember, STAFF_ID, type StaffMemberDetail } from "@/api/staff";
import { formatUtc } from "@/lib/format";
import { accountWords, authenticatorWords, originWords, roleName } from "@/lib/staff-words";
import { personName } from "./Approvals";
import { Loading, PageTitle, ReadProblem, useRead } from "./reading";
import { StaffBadges, staffName } from "./Staff";

function Nobody() {
  return (
    <EmptyState
      icon={<SearchX size={20} />}
      title="Nobody to show"
      headingLevel={1}
      actions={
        <Link href="/staff" prefetch={false} {...buttonProps()}>
          All staff
        </Link>
      }
    >
      There is no member of staff with this address, or your roles do not let you see them.
    </EmptyState>
  );
}

function Roles({ member: m }: { member: StaffMemberDetail }) {
  return (
    <Panel aria-labelledby="roles" className="panel-flush">
      <PanelHeader
        id="roles"
        title="Roles"
        description={
          m.status === "suspended" && m.roles.length > 0
            ? "None of them counts while the person is suspended."
            : undefined
        }
      />
      {m.roles.length > 0 ? (
        <ul className="row-list">
          {m.roles.map((r) => (
            <li key={r.id} className="live-pad">
              <p className="row-title">{roleName(r.role)}</p>
              <p className="row-sub">
                {originWords(r.origin)}, {formatUtc(r.granted_at)}
              </p>
              <p className="row-sub">
                {r.expires_at ? `Runs out at ${formatUtc(r.expires_at)}` : "Has no end"}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <PanelBody>
          <p className="muted">This person holds no role.</p>
        </PanelBody>
      )}
    </Panel>
  );
}

/** The API's own word for a role that was given again. A reason that a person writes is longer. */
const REPLACED = "replaced";

function endWords(r: StaffMemberDetail["former_roles"][number]) {
  if (!r.ended_by) return "Ran out";
  if (r.reason === REPLACED) return `Given again with another end by ${personName(r.ended_by)}`;
  return `Taken away by ${personName(r.ended_by)}${r.reason ? `: ${r.reason}` : ""}`;
}

function FormerRoles({ member: m }: { member: StaffMemberDetail }) {
  return (
    <Panel aria-labelledby="former" className="panel-flush">
      <PanelHeader id="former" title="Former roles" />
      <ul className="row-list">
        {m.former_roles.map((r, i) => (
          <li key={`${r.role}-${r.granted_at}-${i}`} className="live-pad">
            <p className="row-title">{roleName(r.role)}</p>
            <p className="row-sub">
              {formatUtc(r.granted_at)} to {formatUtc(r.ended_at)}
            </p>
            <p className="row-sub">{endWords(r)}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Account({ member: m }: { member: StaffMemberDetail }) {
  return (
    <Panel aria-labelledby="account">
      <PanelHeader id="account" title="Account" />
      <PanelBody>
        <dl className="kv">
          <dt>Email address</dt>
          <dd className="break-anywhere">{m.email ?? "None"}</dd>
          <dt>Account</dt>
          <dd>{accountWords(m.account)}</dd>
          <dt>Invited by</dt>
          <dd>{m.invited_by ? personName(m.invited_by) : "Nobody"}</dd>
          <dt>Since</dt>
          <dd>{formatUtc(m.created_at)}</dd>
          <dt>Last signed in</dt>
          <dd>{m.last_signed_in_at ? formatUtc(m.last_signed_in_at) : "Never"}</dd>
          <dt>Open sessions</dt>
          <dd>{m.active_sessions}</dd>
          <dt>Ways to confirm</dt>
          <dd>
            {m.authenticators.length > 0
              ? m.authenticators.map((a) => (
                  <span key={a.id} className="block">
                    {authenticatorWords(a.kind)}
                    {a.label ? `, ${a.label}` : ""}, added at {formatUtc(a.added_at)}{" "}
                    {a.being_removed ? <Badge tone="warning">Being removed</Badge> : null}
                  </span>
                ))
              : "None that the console knows of"}
          </dd>
          <dt>Number</dt>
          <dd className="mono">{m.id}</dd>
        </dl>
      </PanelBody>
    </Panel>
  );
}

function Member({ id }: { id: string }) {
  const [loaded, again] = useRead(() => getStaffMember(id));
  if (loaded.state === "loading")
    return (
      <div className="stack">
        <PageTitle title="Member of staff" />
        <Loading what="this person" />
      </div>
    );
  if (loaded.state === "failed")
    return loaded.problem.status === 404 ? (
      <Nobody />
    ) : (
      <div className="stack">
        <PageTitle title="Member of staff" />
        <ReadProblem problem={loaded.problem} what="this member of staff" onAgain={again} />
      </div>
    );
  const m = loaded.data;
  return (
    <div className="stack">
      <PageTitle
        title={staffName(m)}
        above={
          <Link href="/staff" prefetch={false}>
            Staff and roles
          </Link>
        }
      >
        <StaffBadges m={m} />
      </PageTitle>
      <div className="split">
        <div className="stack">
          <Roles member={m} />
          {m.former_roles.length > 0 ? <FormerRoles member={m} /> : null}
        </div>
        <Account member={m} />
      </div>
    </div>
  );
}

/** One member of staff. Reads only. */
export function StaffDetail({ id }: { id: string }) {
  return STAFF_ID.test(id) ? <Member key={id} id={id} /> : <Nobody />;
}
