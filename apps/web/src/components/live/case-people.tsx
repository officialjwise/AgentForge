"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Panel, PanelBody, PanelHeader, SelectField } from "@agentforge/ui/react";
import {
  listCaseMembers,
  removeCaseMember,
  setCaseMember,
  type Case,
  type CaseMember,
  type GivenCaseRole,
} from "@/api/cases";
import { apiClient, type ApiResult } from "@/api/client";
import { memberName } from "@/api/members";
import { readCandidates } from "@/api/teams";
import { ProblemNotice } from "@/components/ProblemNotice";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { CASE_ROLES } from "@/lib/live-cases";
import { allows } from "@/lib/live-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import { ConfirmFirst } from "./case-parts";
import { usePages } from "./pages";
import { useLiveOrganization } from "./settings/organization";
import { Loading, LiveProblem, useLiveSession, useNow, useRead } from "./settings/shared";

/** The roles people give each other in a case, and what each one lets somebody do. */
export const GIVEN_ROLES = {
  case_viewer: "Reads the case and the list of its evidence.",
  case_investigator: "Also opens evidence, has it verified and asks for exports.",
  case_lead: "Also changes the case, its scope and its people, and approves others’ exports.",
} as const satisfies Record<GivenCaseRole, string>;
const ROLES = Object.keys(GIVEN_ROLES) as GivenCaseRole[];

/**
 * The people in a case. Who may change them comes from the case's `permissions`, also while it is
 * closed. Nobody adds themselves or changes their own role; the server refuses it, and the page
 * offers no control for it. After a change the list is read again, so it shows what the server has.
 * Giving or taking away the lead is asked first: on some systems one arrow key on a closed select
 * already chooses. The other roles apply at once.
 */
export function CasePeople({ value: c }: { value: Case }) {
  const m = useLiveOrganization();
  const me = useLiveSession().user.id;
  const now = useNow();
  const manage = c.permissions.includes("case.member.manage");
  const { first, rows, more, reload } = usePages(
    (cursor) => listCaseMembers(apiClient(), m.id, c.id, cursor),
    (p) => p.user_id,
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [asking, setAsking] = useState<{ person: string; what: GivenCaseRole | "remove" } | null>(
    null,
  );
  const [said, setSaid] = useState<{ text: string } | null>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const asked = useRef<Element | null>(null);
  // The control that was used goes when the list is read again, so the focus goes to the outcome.
  useEffect(() => {
    if (said) line.current?.focus();
  }, [said]);

  const run = async (request: Promise<ApiResult<unknown>>, done: string) => {
    setBusy(true);
    setProblem(null);
    setSaid(null);
    const result = await request;
    setBusy(false);
    if (result.ok) {
      setAsking(null);
      setSaid({ text: done });
      reload();
    } else setProblem(result.problem);
    return result.ok;
  };
  const leads = rows.filter((p) => p.role === "case_lead").length;
  const giveRole = (p: CaseMember, role: GivenCaseRole) =>
    void run(
      setCaseMember(apiClient(), m.id, c.id, p.user_id, role),
      `${memberName(p)} is ${CASE_ROLES[role].toLowerCase()} now.`,
    );
  /** The question takes the focus; without an answer it goes back to the control that asked. */
  const ask = (p: CaseMember, what: GivenCaseRole | "remove") => {
    asked.current = document.activeElement;
    setProblem(null);
    setAsking({ person: p.user_id, what });
  };
  const cancel = () => {
    setAsking(null);
    if (asked.current instanceof HTMLElement) asked.current.focus();
  };

  return (
    <Panel>
      <PanelHeader
        title="People"
        description="Only they and security administrators can read this case."
      />
      {manage || said || problem ? (
        <PanelBody>
          <div className="stack">
            {manage ? (
              <ConfirmFirst>
                Changing the people in a case takes a recent second factor.
              </ConfirmFirst>
            ) : null}
            {said ? (
              <p ref={line} tabIndex={-1} role="status" className="text-sm" style={{ margin: 0 }}>
                {said.text}
              </p>
            ) : null}
            {problem ? <PeopleProblem problem={problem} /> : null}
            {manage ? (
              <AddPerson
                me={me}
                already={first.state === "done" ? new Set(rows.map((p) => p.user_id)) : null}
                busy={busy}
                onAdd={(person, name, role) =>
                  run(
                    setCaseMember(apiClient(), m.id, c.id, person, role),
                    `${name} is in the case now: ${CASE_ROLES[role].toLowerCase()}.`,
                  )
                }
              />
            ) : null}
          </div>
        </PanelBody>
      ) : null}
      {first.state === "loading" ? (
        <PanelBody>
          <Loading what="people" />
        </PanelBody>
      ) : first.state === "failed" ? (
        <PanelBody>
          <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />
        </PanelBody>
      ) : rows.length === 0 ? (
        <PanelBody>
          <p className="muted" style={{ margin: 0 }}>
            Nobody has been added yet.
            {manage ? "" : " A security administrator adds the people who work on it."}
          </p>
        </PanelBody>
      ) : (
        <ul className="row-list" aria-label="People in this case">
          {rows.map((p) => {
            const mine = p.user_id === me;
            const what = asking?.person === p.user_id ? asking.what : null;
            const lastLead =
              p.role === "case_lead" && leads === 1 && !more
                ? " The case then has no lead, and only security administrators can change it."
                : "";
            return (
              <li key={p.user_id} className="list-row">
                <div className="min-w-0">
                  <span className="break-anywhere">
                    {memberName(p)}
                    {mine ? " (you)" : ""}
                  </span>
                  <div className="meta-line">
                    <span>
                      added <Time iso={p.granted_at} now={now} />
                    </span>
                  </div>
                  {what === "remove" ? (
                    <InlineConfirm
                      key={what}
                      title={`Remove ${memberName(p)} from this case?`}
                      confirmLabel={busy ? "Removing…" : "Remove"}
                      danger
                      onConfirm={() => {
                        if (!busy)
                          void run(
                            removeCaseMember(apiClient(), m.id, c.id, p.user_id),
                            `${memberName(p)} is no longer in the case.`,
                          );
                      }}
                      onCancel={cancel}
                    >
                      They can’t read the case or its evidence any more, unless they are a security
                      administrator. What they did here stays on record.
                      {lastLead}
                    </InlineConfirm>
                  ) : what ? (
                    <InlineConfirm
                      key={what}
                      title={
                        what === "case_lead"
                          ? `Make ${memberName(p)} a lead of this case?`
                          : `Change ${memberName(p)} from lead to ${CASE_ROLES[what].toLowerCase()}?`
                      }
                      confirmLabel={
                        busy ? "Saving…" : what === "case_lead" ? "Make lead" : "Change role"
                      }
                      onConfirm={() => {
                        if (!busy) giveRole(p, what);
                      }}
                      onCancel={cancel}
                    >
                      {what === "case_lead"
                        ? "A lead changes the case, its scope and its people, and approves others’ exports."
                        : `They can’t change the case, its scope or its people any more, unless they are a security administrator.${lastLead}`}
                    </InlineConfirm>
                  ) : null}
                </div>
                <div className="list-aside">
                  {manage && !mine && p.role !== "case_personal" ? (
                    <PersonActions
                      person={p}
                      busy={busy}
                      onRole={(role) =>
                        role === "case_lead" || p.role === "case_lead"
                          ? ask(p, role)
                          : giveRole(p, role)
                      }
                      onRemove={() => ask(p, "remove")}
                    />
                  ) : (
                    CASE_ROLES[p.role]
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {more ? <PanelBody>{more}</PanelBody> : null}
    </Panel>
  );
}

function PersonActions({
  person: p,
  busy,
  onRole,
  onRemove,
}: {
  person: CaseMember;
  busy: boolean;
  onRole: (role: GivenCaseRole) => void;
  onRemove: () => void;
}) {
  return (
    <span className="flex flex-wrap gap-2 justify-end">
      <SelectField
        label={`Role of ${memberName(p)}`}
        hideLabel
        value={p.role}
        disabled={busy}
        onChange={(e) => onRole(e.target.value as GivenCaseRole)}
      >
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {CASE_ROLES[r]}
          </option>
        ))}
      </SelectField>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onRemove}>
        Remove<span className="af-sr-only"> {memberName(p)}</span>
      </Button>
    </span>
  );
}

/** `already` is null while the people are being read: then nobody can be added twice by mistake. */
function AddPerson({
  me,
  already,
  busy,
  onAdd,
}: {
  me: string;
  already: ReadonlySet<string> | null;
  busy: boolean;
  onAdd: (person: string, name: string, role: GivenCaseRole) => Promise<boolean>;
}) {
  const m = useLiveOrganization();
  const [candidates, reload] = useRead(() => readCandidates(apiClient(), m.id));
  const [person, setPerson] = useState("");
  const [role, setRole] = useState<GivenCaseRole>("case_viewer");
  if (candidates.state === "loading") return <Loading what="the organization’s members" />;
  if (candidates.state === "failed")
    return (
      <LiveProblem
        problem={candidates.problem}
        retryAfter={candidates.retryAfter}
        onRetry={reload}
      />
    );
  const { complete, members } = candidates.data;
  const others = members.filter((p) => p.user_id !== me && !already?.has(p.user_id));
  if (others.length === 0 && complete && already)
    return (
      <p className="text-sm muted" style={{ margin: 0 }}>
        Everybody else in {m.name} is in this case already.
        {allows(m, "invitation.manage") ? " Invite people in Settings to add more." : ""}
      </p>
    );
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const chosen = others.find((p) => p.user_id === person);
    if (!chosen || busy || !already) return;
    if (await onAdd(person, memberName(chosen), role)) setPerson("");
  };
  return (
    <form className="stack" style={{ gap: "1rem" }} onSubmit={(e) => void onSubmit(e)}>
      <SelectField
        id="case-person"
        label="Add a person"
        value={person}
        hint={
          complete
            ? "Members of the organization. You can’t add yourself."
            : `Lists the first ${members.length} members of ${m.name}. You can’t add yourself.`
        }
        onChange={(e) => setPerson(e.target.value)}
      >
        <option value="">Choose a person</option>
        {others.map((p) => (
          <option key={p.user_id} value={p.user_id}>
            {memberName(p)}
            {p.email && p.name ? ` (${p.email})` : ""}
          </option>
        ))}
      </SelectField>
      <SelectField
        id="case-person-role"
        label="Role"
        value={role}
        hint={GIVEN_ROLES[role]}
        onChange={(e) => setRole(e.target.value as GivenCaseRole)}
      >
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {CASE_ROLES[r]}
          </option>
        ))}
      </SelectField>
      <div>
        <Button type="submit" variant="secondary" disabled={!person || busy || !already}>
          {busy ? "Saving…" : "Add to case"}
        </Button>
      </div>
    </form>
  );
}

function PeopleProblem({ problem }: { problem: Problem }) {
  if (problem.code !== "quota.exceeded") return <LiveProblem problem={problem} />;
  return (
    <ProblemNotice
      view={{
        ...describeProblem(problem),
        title: "The case is full",
        message: "A case holds a limited number of people. Remove somebody to add another.",
      }}
    />
  );
}
