"use client";

import { MailPlus, UserMinus, UserPlus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useId, useState } from "react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Dialog,
  Panel,
  PanelBody,
  PanelHeader,
  TextField,
} from "@agentforge/ui/react";
import { decideGrant, decideInitiate, grantRow } from "@/domain/decide";
import { ROLE_IDS, ROLES, type RoleId } from "@/domain/roles";
import { formatDate, formatUtc } from "@/lib/format";
import { actions, actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { GuardedButton } from "../../ui/Guarded";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid } from "../../ui/DataGrid";
import { toast } from "../../ui/Toaster";
import { ClassChip, PageHeader, StateBadge } from "../../ui/kit";
import { staffName } from "../common";

function InvitePreview() {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState(false);
  const nameErr = name.trim().length < 2 ? "Enter the person's name." : undefined;
  const emailErr = !/^[^\s@]+@staff\.example\.test$/.test(email.trim())
    ? "Use a staff address on the staff identity domain (synthetic: name@staff.example.test)."
    : undefined;
  const close = () => {
    setOpen(false);
    setName("");
    setEmail("");
    setTouched(false);
    setDone(false);
  };
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <MailPlus size={16} aria-hidden="true" /> Invite staff (preview)
      </Button>
      <Dialog
        open={open}
        onClose={close}
        titleId={titleId}
        actions={
          done ? (
            <Button variant="primary" onClick={close}>
              Close
            </Button>
          ) : (
            <>
              <Button onClick={close}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  setTouched(true);
                  if (!nameErr && !emailErr) setDone(true);
                }}
              >
                Check invitation
              </Button>
            </>
          )
        }
      >
        <div className="stack" style={{ gap: "1rem" }}>
          <h2 id={titleId} className="af-panel-title" style={{ fontSize: "var(--af-text-lg)" }}>
            Invite a staff member
          </h2>
          {done ? (
            <Alert tone="info" title="Not sent: preview only">
              <p>
                The details are valid. No invitation was sent and nothing was stored: staff accounts
                live in the staff identity realm, which arrives with 3C. An invitation grants no
                role; roles are proposed and approved separately.
              </p>
              <p style={{ marginTop: "0.5rem" }}>
                No matrix row defines staff invitations yet; recorded as a 3C gap in the handoff.
              </p>
            </Alert>
          ) : (
            <>
              <TextField
                label="Name"
                value={name}
                error={touched ? nameErr : undefined}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
              />
              <TextField
                label="Staff email"
                type="email"
                hint="Synthetic domain only in the preview."
                value={email}
                error={touched ? emailErr : undefined}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="off"
              />
            </>
          )}
        </div>
      </Dialog>
    </>
  );
}

function SuspendPreview({ s, id }: { s: PreviewState; id: string }) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const p = s.staff.find((x) => x.id === id)!;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setOpen(true)}
        aria-label={`Suspension impact for ${p.name}`}
      >
        <UserMinus size={14} aria-hidden="true" /> Suspension impact
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        titleId={titleId}
        actions={
          <Button variant="primary" onClick={() => setOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="stack" style={{ gap: "0.75rem" }}>
          <h2 id={titleId} className="af-panel-title" style={{ fontSize: "var(--af-text-lg)" }}>
            Suspending {p.name}: impact preview
          </h2>
          <dl className="kv">
            <dt>Grants that lapse</dt>
            <dd>{p.roles.map((r) => ROLES[r].label).join(", ") || "None"}</dd>
            <dt>Sessions</dt>
            <dd>Every staff session revoked (FR-ADM-006)</dd>
            <dt>Open proposals</dt>
            <dd>
              {s.approvals.filter((a) => a.proposerId === p.id && a.state === "proposed").length}{" "}
              would need cancelling or reassignment
            </dd>
            <dt>Owner invariant</dt>
            <dd>
              {p.roles.includes("platform_owner")
                ? "Refused if this is the last active Platform Owner"
                : "Not affected"}
            </dd>
          </dl>
          <Alert tone="info" title="Preview of impact only">
            Staff suspension is not yet a matrix row; 3C defines it with the staff realm. This
            dialog changes nothing.
          </Alert>
        </div>
      </Dialog>
    </>
  );
}

export function StaffScreen() {
  const s = usePreviewState();
  const focus = useSearchParams().get("focus");
  const dlg = useActionDialog();
  if (!s) return null;
  const me = actorOf(s);
  const canPropose = decideInitiate(me, 7);
  const proposals = s.approvals
    .filter((a) => a.kind === "role_grant")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const candidates = s.staff.filter((p) => p.status !== "suspended");

  const openProposal = () =>
    dlg.open({
      title: "Propose a role grant",
      cls: "B or C²",
      row: 7,
      summary: (
        <p>
          Appointments to Infrastructure, Finance, AI Operations, Release, Support or Auditor are
          class B (row 7). Owner, Super or Security, or widening someone&apos;s authority, is class
          C (row 8) and needs an independent Platform Owner. Nobody can grant a role to themselves
          (row 9, class D).
        </p>
      ),
      fields: [
        {
          name: "target",
          label: "Staff member",
          type: "select",
          initial: candidates.find((p) => p.id !== me.id)?.id,
          options: candidates.map((p) => ({
            value: p.id,
            label: `${p.name}${p.id === me.id ? " (you)" : ""}`,
          })),
        },
        {
          name: "role",
          label: "Role",
          type: "select",
          initial: "support_agent",
          options: ROLE_IDS.map((r) => ({
            value: r,
            label: `${ROLES[r].label} · class ${grantRow(r) === 8 ? "C" : "B"}`,
          })),
        },
      ],
      confirmLabel: "Confirm and propose",
      run: (reason, v) => actions.proposeRoleGrant(v.target!, v.role as RoleId, reason),
    });

  return (
    <div className="stack">
      <PageHeader
        panelId="staff"
        title="Staff and roles"
        lede="Platform principals hold no tenant membership. A person who is also a customer has two separate accounts. Ownership implies no operational role."
        actions={
          <>
            <InvitePreview />
            <GuardedButton
              variant="primary"
              size="md"
              decision={canPropose}
              attempt={() => actions.attempt("Propose a role grant", 7, "staff directory")}
              onAllowed={openProposal}
            >
              <UserPlus size={16} aria-hidden="true" /> Propose role
            </GuardedButton>
          </>
        }
      />

      <Panel aria-labelledby="dir" className="panel-flush">
        <PanelHeader
          id="dir"
          title="Staff directory"
          description={`${s.staff.length} synthetic principals on the staff domain. Authenticators are virtual in the preview.`}
        />
        <DataGrid
          caption="Staff directory"
          rows={s.staff}
          rowKey={(p) => p.id}
          initialQuery={focus ? s.staff.find((p) => p.id === focus)?.name : undefined}
          searchText={(p) =>
            `${p.name} ${p.email} ${p.id} ${p.roles.map((r) => ROLES[r].label).join(" ")}`
          }
          searchPlaceholder="Search name, email or role"
          filters={[
            {
              id: "status",
              label: "Status",
              options: ["active", "invited", "suspended"].map((v) => ({ value: v, label: v })),
              test: (p, v) => p.status === v,
            },
            {
              id: "role",
              label: "Role",
              options: ROLE_IDS.map((r) => ({ value: r, label: ROLES[r].label })),
              test: (p, v) => p.roles.includes(v as RoleId),
            },
          ]}
          columns={[
            {
              id: "name",
              header: "Name",
              minWidth: "15rem",
              sort: (p) => p.name,
              cell: (p) => (
                <span className="flex items-center gap-2" id={`staff-${p.id}`}>
                  <Avatar name={p.name} size="sm" />
                  <span className="min-w-0">
                    <span className="block font-medium">
                      {p.name}
                      {p.id === me.id ? <span className="subtle"> (you)</span> : null}
                    </span>
                    <span
                      className="block subtle mono"
                      style={{ fontSize: "var(--af-text-xs)", whiteSpace: "nowrap" }}
                    >
                      {p.email}
                    </span>
                  </span>
                </span>
              ),
            },
            {
              id: "roles",
              header: "Roles",
              minWidth: "12rem",
              sort: (p) => p.roles.length,
              cell: (p) => (
                <span className="chip-list">
                  {p.roles.length ? (
                    p.roles.map((r) => (
                      <Badge key={r} tone="neutral">
                        {ROLES[r].label}
                        {p.grantExpiry?.[r] ? ` · until ${formatDate(p.grantExpiry[r]!)}` : ""}
                      </Badge>
                    ))
                  ) : (
                    <span className="subtle">No role</span>
                  )}
                </span>
              ),
            },
            {
              id: "status",
              header: "Status",
              sort: (p) => p.status,
              cell: (p) => <StateBadge state={p.status} />,
            },
            {
              id: "id",
              header: "Principal",
              defaultHidden: true,
              cell: (p) => <CopyValue value={p.id} />,
            },
            {
              id: "auth",
              header: "Authenticator",
              defaultHidden: true,
              cell: (p) => <span className="muted">{p.authenticator}</span>,
              nowrap: true,
            },
            { id: "origin", header: "Origin", sort: (p) => p.origin, cell: (p) => p.origin },
            {
              id: "last",
              header: "Last active",
              sort: (p) => p.lastActive ?? "",
              nowrap: true,
              cell: (p) => (
                <span className="mono subtle">
                  {p.lastActive ? formatUtc(p.lastActive) : "Never"}
                </span>
              ),
            },
            {
              id: "actions",
              header: "Suspend",
              hideable: false,
              cell: (p) => (p.status === "active" ? <SuspendPreview s={s} id={p.id} /> : null),
            },
          ]}
          rowActions={(p) => [
            {
              label: "Copy principal ID",
              onSelect: () => {
                void navigator.clipboard?.writeText(p.id);
                toast({ tone: "info", title: "Copied", body: p.id });
              },
            },
            { label: "Role proposals for this person", href: `/approvals?view=all` },
            { label: "Audit records", href: `/audit?actor=${p.id}` },
          ]}
          rowTone={(p) => (p.status === "suspended" ? "warning" : undefined)}
          stateLabel="the staff directory"
          empty={{
            title: "No staff principals",
            body: "Only the bootstrap ceremony creates the first one.",
          }}
        />
      </Panel>

      <div className="split">
        <Panel aria-labelledby="props">
          <PanelHeader
            id="props"
            title="Role proposals"
            description="Every grant goes through an approval request."
            actions={<Link href="/approvals?view=all">All approvals</Link>}
          />
          <ul className="row-list" aria-label="Role proposals">
            {proposals.map((a) => (
              <li key={a.id}>
                <Link href={`/approvals/${a.id}`} className="row-link">
                  <span className="row-main">
                    <span className="row-title block">{a.title}</span>
                    <span className="row-sub block">
                      Proposed by {staffName(s, a.proposerId)} · {formatUtc(a.createdAt)}
                      {a.approverId ? ` · decided by ${staffName(s, a.approverId)}` : ""}
                    </span>
                  </span>
                  <ClassChip cls={a.cls} />
                  <StateBadge state={a.state} />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel aria-labelledby="rules">
          <PanelHeader
            id="rules"
            title="Grant rules"
            description="Checked at proposal time and again by the server."
          />
          <PanelBody>
            <ul className="stack" style={{ gap: "0.5rem", margin: 0, paddingLeft: "1.1rem" }}>
              <li>
                Nobody grants a role to themselves or approves their own proposal (row 9, class D).
              </li>
              <li>The Platform Auditor excludes every mutating role; never waived.</li>
              <li>
                Finance and Super Administrator are not held together, except as a recorded
                bootstrap exception.
              </li>
              <li>A time-bound grant lapses at its expiry without anyone acting.</li>
              <li>There is always at least one active Platform Owner.</li>
            </ul>
            {decideGrant(me, me, "platform_owner").ok ? null : (
              <p className="subtle" style={{ marginTop: "0.75rem", fontSize: "var(--af-text-xs)" }}>
                Try proposing a role for yourself to see the refusal recorded.
              </p>
            )}
          </PanelBody>
        </Panel>
      </div>
      {dlg.element}
    </div>
  );
}
