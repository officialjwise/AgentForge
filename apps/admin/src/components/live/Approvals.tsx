"use client";

import { Inbox } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge, Button, buttonProps, EmptyState, Panel } from "@agentforge/ui/react";
import { APPROVAL_VIEWS, listApprovals, type Approval, type ApprovalView } from "@/api/approvals";
import { CLASS_LABEL } from "@/domain/matrix";
import { stateWords } from "@/lib/approval-words";
import { formatUtc } from "@/lib/format";
import { TabPanel, Tabs } from "../ui/Tabs";
import { Loading, PageTitle, ReadProblem, usePages } from "./reading";

const VIEWS: Record<ApprovalView, { label: string; empty: string }> = {
  to_decide: { label: "To decide", empty: "No request waits for a decision that you can make." },
  mine: { label: "My requests", empty: "You have not asked for anything that needs a decision." },
  all: { label: "All", empty: "There is no request that you may see." },
};

export const personName = (p: { name: string | null; staff_id: string }) => p.name ?? p.staff_id;

export function ApprovalBadges({ a }: { a: Approval }) {
  const { label, tone } = stateWords(a.state);
  return (
    <span className="chip-list">
      <span className="class-chip" data-cls={a.class === "routine" ? undefined : a.class}>
        {a.class === "routine" ? "Routine" : `Class ${a.class}`}
        <span className="af-sr-only"> {CLASS_LABEL[a.class]}</span>
      </span>
      {a.mode === "single_operator" ? <Badge tone="warning">One person alone</Badge> : null}
      <Badge tone={tone}>{label}</Badge>
    </span>
  );
}

function deadline(a: Approval): string | null {
  if (a.state === "proposed") return `Can be decided until ${formatUtc(a.expires_at)}`;
  if (a.state === "cooling_off" && a.held_until)
    return `Happens at ${formatUtc(a.held_until)} unless somebody stops it`;
  return null;
}

function ApprovalList({ view }: { view: ApprovalView }) {
  const { rows, busy, problem, more, again } = usePages((cursor) => listApprovals(view, cursor));
  const nothing = rows.length === 0;
  if (nothing && busy) return <Loading what="requests" />;
  if (nothing && problem)
    return <ReadProblem problem={problem} what="the requests" onAgain={again} />;
  if (nothing)
    return (
      <EmptyState icon={<Inbox size={20} />} title="Nothing here" headingLevel={3}>
        {VIEWS[view].empty}
      </EmptyState>
    );
  return (
    <>
      <ul className="row-list">
        {rows.map((a) => (
          <li key={a.id}>
            <Link href={`/approvals/${a.id}`} prefetch={false} className="row-link row-wrap">
              <span className="row-main">
                <span className="row-title block">{a.title}</span>
                <span className="row-sub block">{a.target.label ?? a.target.id}</span>
                <span className="row-sub block">
                  {personName(a.requested_by)} asked at {formatUtc(a.requested_at)}
                </span>
                {deadline(a) ? <span className="row-sub block">{deadline(a)}</span> : null}
              </span>
              <ApprovalBadges a={a} />
            </Link>
          </li>
        ))}
      </ul>
      {problem ? (
        <ReadProblem problem={problem} what="the next requests" onAgain={again} />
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

/**
 * The requests that somebody has to decide about, as far as the API shows them to this person.
 * `reviews`: this person may also read what somebody looks at afterwards.
 */
export function Approvals({ reviews }: { reviews: boolean }) {
  const router = useRouter();
  const wanted = useSearchParams().get("view");
  const view = APPROVAL_VIEWS.find((v) => v === wanted) ?? "to_decide";
  return (
    <div className="stack">
      <PageTitle
        title="Approvals"
        lede="Changes that somebody has asked for. Usually somebody else decides. While one person runs the platform alone, some of them happen after a waiting time instead."
      >
        {reviews ? (
          <Link href="/approvals/reviews" prefetch={false} {...buttonProps({ size: "sm" })}>
            Reviews
          </Link>
        ) : null}
      </PageTitle>
      <Panel aria-labelledby="approvals-list" className="panel-flush">
        <h2 id="approvals-list" className="af-sr-only">
          Requests, newest first
        </h2>
        <Tabs
          idBase="approvals"
          label="Which requests"
          tabs={APPROVAL_VIEWS.map((id) => ({ id, label: VIEWS[id].label }))}
          value={view}
          onChange={(id) => router.replace(`/approvals?view=${id}`, { scroll: false })}
        />
        <TabPanel idBase="approvals" id={view} value={view}>
          <ApprovalList key={view} view={view} />
        </TabPanel>
      </Panel>
    </div>
  );
}
