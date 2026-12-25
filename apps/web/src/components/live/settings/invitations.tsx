"use client";

import { Mail } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, Button, SelectField, TextField, type BadgeTone } from "@agentforge/ui/react";
import { apiClient, newIdempotencyKey } from "@/api/client";
import {
  createInvitation,
  deliveryNote,
  invitationEmail,
  invitationEmailError,
  listInvitations,
  resendInvitation,
  revokeInvitation,
  type Invitation,
  type InvitationStatus,
} from "@/api/invitations";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { SettingsGroup } from "@/components/settings/layout";
import { useUnsavedChanges } from "@/components/settings/settings-context";
import { FilterSelect } from "@/components/workspace/controls";
import { allows } from "@/lib/live-sections";
import { describeProblem, type Problem } from "@/lib/problems";
import { ORG_ROLE_SUMMARIES } from "@/lib/role-summaries";
import { ORG_ROLES, ORG_ROLE_LABELS, type OrgRole } from "@/lib/roles";
import { useLiveOrganization } from "./organization";
import { Loading, LiveProblem, useNow, useRead } from "./shared";

const STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
  expired: "Expired",
};
const STATUS_TONES: Record<InvitationStatus, BadgeTone> = {
  pending: "accent",
  accepted: "success",
  declined: "neutral",
  revoked: "neutral",
  expired: "warning",
};

/** Field errors the API gives for an invitation, mapped to the form's fields. */
export function invitationFieldErrors(problem: Problem): { email?: string } {
  const view = describeProblem(problem);
  if (view.state === "fields" && view.fields.some((f) => f.pointer === "/email"))
    return { email: "Enter a complete email address, with an @ and a domain." };
  return {};
}

/**
 * People › Invitations in the live app. Reading needs `invitation.read`; inviting, resending and
 * withdrawing need `invitation.manage`. The API sends every email and decides seats, members and
 * duplicates; this page says only what the API answered, and an expiry only as the API gives it.
 */
export function LiveInvitationsGroup() {
  const org = useLiveOrganization();
  const manage = allows(org, "invitation.manage");
  const [show, setShow] = useState<"pending" | "all">("pending");
  const [generation, setGeneration] = useState(0);
  if (!allows(org, "invitation.read"))
    return (
      <SettingsGroup id="invitations" title="Invitations">
        <p className="sd-readonly">
          Your role doesn’t include invitations. Owners and admins invite people.
        </p>
      </SettingsGroup>
    );
  return (
    <SettingsGroup
      id="invitations"
      title="Invitations"
      description="Each invitation expires at the time shown, unless it is accepted first."
    >
      {manage ? (
        <InviteForm onSent={() => setGeneration((n) => n + 1)} />
      ) : (
        <p className="sd-readonly">
          Read-only for {ORG_ROLE_LABELS[org.role]}. Owners and admins invite people.
        </p>
      )}
      <div className="sd-toolbar">
        <FilterSelect
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: "pending", label: "Pending" },
            { value: "all", label: "All, including past" },
          ]}
        />
      </div>
      <InvitationsList
        key={`${show}:${generation}`}
        orgId={org.id}
        pending={show === "pending"}
        manage={manage}
      />
    </SettingsGroup>
  );
}

function InviteForm({ onSent }: { onSent: () => void }) {
  const org = useLiveOrganization();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("member");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sent, setSent] = useState<Invitation | null>(null);
  // One key per invitation body, kept when the same body is sent again after a lost answer.
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);

  async function invite(): Promise<boolean> {
    const message = invitationEmailError(email);
    setError(message ?? undefined);
    if (message) {
      queueMicrotask(() => document.getElementById("invite-email")?.focus());
      return false;
    }
    const body = { email: invitationEmail(email), role };
    const signature = JSON.stringify(body);
    const key = attempt?.body === signature ? attempt.key : newIdempotencyKey();
    setAttempt({ body: signature, key });
    setBusy(true);
    setProblem(null);
    setSent(null);
    const result = await createInvitation(apiClient(), org.id, body, key);
    setBusy(false);
    if (result.ok) {
      setSent(result.data);
      setEmail("");
      setAttempt(null);
      onSent();
      return true;
    }
    // The same key only where the API says the same request may be tried again
    // (docs/api/conventions.md 3.5).
    if (!result.problem.retryable) setAttempt(null);
    const fields = invitationFieldErrors(result.problem);
    if (fields.email) setError(fields.email);
    else setProblem(result.problem);
    return false;
  }
  useUnsavedChanges(email.trim() !== "", {
    label: "Invitation",
    save: invite,
    discard: () => {
      setEmail("");
      setError(undefined);
      setProblem(null);
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void invite();
  };
  const note = sent ? deliveryNote(sent.delivery) : null;
  return (
    <form className="sd-inline-form" noValidate onSubmit={onSubmit}>
      <div className="sd-fields">
        <TextField
          id="invite-email"
          type="email"
          label="Email address"
          value={email}
          error={error}
          autoComplete="off"
          maxLength={254}
          onChange={(e) => {
            setSent(null);
            setEmail(e.target.value);
            if (error) setError(undefined);
          }}
        />
        <SelectField
          id="invite-role"
          label="Role"
          hint={ORG_ROLE_SUMMARIES[role]}
          value={role}
          onChange={(e) => setRole(e.target.value as OrgRole)}
        >
          {ORG_ROLES.map((r) => (
            <option key={r} value={r}>
              {ORG_ROLE_LABELS[r]}
            </option>
          ))}
        </SelectField>
      </div>
      {problem ? <LiveProblem problem={problem} /> : null}
      <div className="sd-inline-actions">
        <span className="sd-savebar-status" role="status" aria-live="polite">
          {sent ? (
            <span className="tone-success">
              Invited {sent.email} as {ORG_ROLE_LABELS[sent.role]}.{note ? ` ${note}.` : ""}
            </span>
          ) : null}
        </span>
        <Button type="submit" variant="primary" disabled={busy}>
          <Mail size={14} aria-hidden="true" /> {busy ? "Sending…" : "Send invitation"}
        </Button>
      </div>
    </form>
  );
}

function InvitationsList({
  orgId,
  pending,
  manage,
}: {
  orgId: string;
  pending: boolean;
  manage: boolean;
}) {
  const status = pending ? "pending" : null;
  const [first, reload] = useRead(() => listInvitations(apiClient(), orgId, { status }));
  const [more, setMore] = useState<{ rows: Invitation[]; cursor: string | null } | null>(null);
  const [changed, setChanged] = useState<Record<string, Invitation>>({});
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreProblem, setMoreProblem] = useState<Problem | null>(null);
  const now = useNow();
  if (first.state === "loading") return <Loading what="invitations" />;
  if (first.state === "failed")
    return <LiveProblem problem={first.problem} retryAfter={first.retryAfter} onRetry={reload} />;
  const base = more ? more.rows : first.data.data;
  const rows = base.map((i) => changed[i.id] ?? i);
  const cursor = more ? more.cursor : first.data.nextCursor;
  const showMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreProblem(null);
    const result = await listInvitations(apiClient(), orgId, { status, cursor });
    setLoadingMore(false);
    if (result.ok) {
      const seen = new Set(base.map((i) => i.id));
      setMore({
        rows: [...base, ...result.data.data.filter((i) => !seen.has(i.id))],
        cursor: result.data.nextCursor,
      });
    } else setMoreProblem(result.problem);
  };
  if (rows.length === 0)
    return (
      <p className="sd-empty" role="status">
        {pending ? "No pending invitations." : "No invitations have been sent."}
      </p>
    );
  return (
    <>
      <ul className="sd-list">
        {rows.map((i) => (
          <InvitationRow
            key={i.id}
            orgId={orgId}
            invitation={i}
            manage={manage}
            now={now}
            onChanged={(next) => setChanged((c) => ({ ...c, [next.id]: next }))}
          />
        ))}
      </ul>
      {moreProblem ? <LiveProblem problem={moreProblem} onRetry={() => void showMore()} /> : null}
      {cursor ? (
        <Button size="sm" variant="ghost" disabled={loadingMore} onClick={() => void showMore()}>
          {loadingMore ? "Loading…" : "Show more invitations"}
        </Button>
      ) : null}
    </>
  );
}

function InvitationRow({
  orgId,
  invitation: i,
  manage,
  now,
  onChanged,
}: {
  orgId: string;
  invitation: Invitation;
  manage: boolean;
  now: string;
  onChanged: (next: Invitation) => void;
}) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [busy, setBusy] = useState<"resend" | "revoke" | null>(null);
  const [problem, setProblem] = useState<{ problem: Problem; retryAfter?: number } | null>(null);
  const [resendKey, setResendKey] = useState(() => newIdempotencyKey());
  const [done, setDone] = useState<string | null>(null);
  const note = i.status === "pending" ? deliveryNote(i.delivery) : null;

  async function resend() {
    setBusy("resend");
    setProblem(null);
    setDone(null);
    const result = await resendInvitation(apiClient(), orgId, i.id, resendKey);
    setBusy(null);
    if (result.ok) {
      setResendKey(newIdempotencyKey());
      setDone("Sent again with a new link.");
      onChanged(result.data);
    } else {
      if (!result.problem.retryable) setResendKey(newIdempotencyKey());
      setProblem({ problem: result.problem, retryAfter: result.retryAfter });
    }
  }
  async function revoke() {
    setConfirmRevoke(false);
    setBusy("revoke");
    setProblem(null);
    const result = await revokeInvitation(apiClient(), orgId, i.id);
    setBusy(null);
    if (result.ok) onChanged({ ...i, status: "revoked" });
    else setProblem({ problem: result.problem });
  }

  return (
    <li className="sd-list-row">
      <div className="min-w-0">
        <span className="sd-row-label break-anywhere">{i.email}</span>
        <p className="sd-row-hint">
          {ORG_ROLE_LABELS[i.role]}
          {i.invited_by.name ? ` · by ${i.invited_by.name}` : ""} · sent{" "}
          <Time iso={i.sent_at} now={now} />
          {i.status === "pending" ? (
            <>
              {" "}
              · expires <Time iso={i.expires_at} now={now} />
            </>
          ) : null}
          {i.send_count > 1 ? ` · sent ${i.send_count} times` : ""}
          {note ? ` · ${note}` : ""}
        </p>
        {done ? <p className="sd-row-hint tone-success">{done}</p> : null}
      </div>
      <div className="sd-list-actions">
        <Badge tone={STATUS_TONES[i.status]}>{STATUS_LABELS[i.status]}</Badge>
        {manage && (i.status === "pending" || i.status === "expired") ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy !== null}
            onClick={() => void resend()}
          >
            {busy === "resend" ? "Sending…" : "Resend"}
            <span className="af-sr-only"> to {i.email}</span>
          </Button>
        ) : null}
        {manage && i.status === "pending" ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy !== null}
            onClick={() => setConfirmRevoke(true)}
          >
            Revoke<span className="af-sr-only"> invitation to {i.email}</span>
          </Button>
        ) : null}
      </div>
      {problem ? <LiveProblem problem={problem.problem} retryAfter={problem.retryAfter} /> : null}
      {confirmRevoke ? (
        <InlineConfirm
          title="Revoke this invitation?"
          confirmLabel="Revoke"
          danger
          onCancel={() => setConfirmRevoke(false)}
          onConfirm={() => void revoke()}
        >
          The link in the email stops working. You can invite the same address again later.
        </InlineConfirm>
      ) : null}
    </li>
  );
}
