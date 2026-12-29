"use client";

import { Users } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, EmptyState, Panel, TextField } from "@agentforge/ui/react";
import { listStaff, SEARCH_MAX, type StaffMember, type StaffStatus } from "@/api/staff";
import { oneLine } from "@/lib/change-words";
import { formatUtc } from "@/lib/format";
import { roleName } from "@/lib/staff-words";
import { TabPanel, Tabs } from "../ui/Tabs";
import { Loading, PageTitle, ReadProblem, usePages } from "./reading";

const VIEWS = ["all", "active", "suspended"] as const;
type View = (typeof VIEWS)[number];
const LABEL: Record<View, string> = { all: "All", active: "Active", suspended: "Suspended" };
const STATUS: Record<View, StaffStatus | undefined> = {
  all: undefined,
  active: "active",
  suspended: "suspended",
};

export const staffName = (m: Pick<StaffMember, "id" | "name" | "email">) =>
  m.name ?? m.email ?? m.id;

export function StaffBadges({ m }: { m: Pick<StaffMember, "status" | "invited"> }) {
  return (
    <span className="chip-list">
      {m.invited ? <Badge>Never signed in</Badge> : null}
      <Badge tone={m.status === "active" ? "success" : "danger"}>
        {m.status === "active" ? "Active" : "Suspended"}
      </Badge>
    </span>
  );
}

function StaffList({ view, q }: { view: View; q: string }) {
  const { rows, busy, problem, more, again } = usePages((cursor) =>
    listStaff({ status: STATUS[view], q }, cursor),
  );
  const nothing = rows.length === 0;
  if (nothing && busy) return <Loading what="the staff" />;
  if (nothing && problem) return <ReadProblem problem={problem} what="the staff" onAgain={again} />;
  if (nothing)
    return (
      <EmptyState icon={<Users size={20} />} title="Nobody here" headingLevel={3}>
        {q ? "Nobody in this view matches your search." : "Nobody is in this view."}
      </EmptyState>
    );
  return (
    <>
      <ul className="row-list">
        {rows.map((m) => (
          <li key={m.id}>
            <Link href={`/staff/${m.id}`} prefetch={false} className="row-link row-wrap">
              <span className="row-main">
                <span className="row-title block">{staffName(m)}</span>
                {m.email && m.email !== staffName(m) ? (
                  <span className="row-sub block">{m.email}</span>
                ) : null}
                <span className="row-sub block">
                  {m.roles.map((r) => roleName(r.role)).join(", ") || "No role"}
                </span>
                {m.last_signed_in_at ? (
                  <span className="row-sub block">
                    Last signed in at {formatUtc(m.last_signed_in_at)}
                  </span>
                ) : null}
              </span>
              <StaffBadges m={m} />
            </Link>
          </li>
        ))}
      </ul>
      {problem ? (
        <ReadProblem problem={problem} what="the next members of staff" onAgain={again} />
      ) : more ? (
        <div className="live-pad">
          <Button pending={busy} onClick={more}>
            Show more
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** Everybody with a staff account, as the API lists them. */
export function Staff() {
  const router = useRouter();
  const wanted = useSearchParams().get("status");
  const view = VIEWS.find((v) => v === wanted) ?? "all";
  // A name or an address of a person, so it stays out of the address of the page.
  const [text, setText] = useState("");
  const [search, setSearch] = useState({ q: "", count: 0 });
  return (
    <div className="stack">
      <PageTitle
        title="Staff and roles"
        lede="Who works on the platform and which roles they hold. Nothing can be changed here yet."
      />
      <Panel aria-labelledby="staff-list" className="panel-flush">
        <h2 id="staff-list" className="af-sr-only">
          Members of staff
        </h2>
        <form
          role="search"
          className="live-pad live-search"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch((now) => ({ q: oneLine(text), count: now.count + 1 }));
          }}
        >
          <TextField
            label="Name or email address"
            type="search"
            autoComplete="off"
            maxLength={SEARCH_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit">Search</Button>
        </form>
        <Tabs
          idBase="staff"
          label="Which members of staff"
          tabs={VIEWS.map((id) => ({ id, label: LABEL[id] }))}
          value={view}
          onChange={(id) => router.replace(`/staff?status=${id}`, { scroll: false })}
        />
        <TabPanel idBase="staff" id={view} value={view}>
          <StaffList key={`${view} ${search.count}`} view={view} q={search.q} />
        </TabPanel>
      </Panel>
    </div>
  );
}
