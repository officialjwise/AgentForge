"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Avatar, Badge, Button, SelectField, TextField } from "@agentforge/ui/react";
import {
  getMe,
  leaveOrganization,
  listMyInvitations,
  listMyOrganizations,
  updateMe,
  type InvitationOffer,
  type Me,
  type Membership,
  type ProfileChange,
} from "@/api/account";
import { apiClient } from "@/api/client";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { PersonalScopeLine, Row, SettingsGroup } from "@/components/settings/layout";
import { useUnsavedChanges } from "@/components/settings/settings-context";
import { ORG_STATUS_LABELS } from "@/lib/org-status";
import { describeProblem, type Problem } from "@/lib/problems";
import { ORG_ROLE_LABELS } from "@/lib/roles";
import { UNSAFE_TEXT } from "@/lib/text-rules";
import { timeZoneOptions } from "@/lib/time-zones";
import { useCurrentLiveOrganization } from "./organization";
import {
  AccountActionBanner,
  AccountActionLink,
  Loading,
  LiveProblem,
  useNow,
  useInvitationDecision,
  useRead,
} from "./shared";

/** Settings → Account in the live app: the profile, the identity and the person's organizations. */
export function LiveAccountPanel() {
  const [me, reloadMe] = useRead(() => getMe(apiClient()));
  return (
    <>
      <PersonalScopeLine />
      <AccountActionBanner />
      {me.state === "loading" ? (
        <Loading what="your profile" />
      ) : me.state === "failed" ? (
        <LiveProblem problem={me.problem} retryAfter={me.retryAfter} onRetry={reloadMe} />
      ) : (
        <>
          <ProfileForm key={me.data.revision} me={me.data} onReload={reloadMe} />
          <SettingsGroup
            id="identity"
            title="Identity"
            description="Your sign-in is managed by your identity provider, not by AgentForge."
          >
            <IdentityRows me={me.data} />
          </SettingsGroup>
        </>
      )}
      <OrganizationsGroup />
    </>
  );
}

/* Profile ------------------------------------------------------------------------------------ */

const LIMITS = { display_name: 100, title: 100 } as const;

type Draft = { display_name: string; title: string; time_zone: string };
type FieldErrors = Partial<Record<keyof Draft, string>>;

const draftOf = (me: Me): Draft => ({
  display_name: me.display_name ?? "",
  title: me.title ?? "",
  time_zone: me.time_zone ?? "",
});

/** The change to send: trimmed, and an empty field clears the value (null), as the contract says. */
export function profileChange(draft: Draft): ProfileChange {
  const clean = (v: string) => (v.trim() === "" ? null : v.trim());
  return {
    display_name: clean(draft.display_name),
    title: clean(draft.title),
    time_zone: draft.time_zone === "" ? null : draft.time_zone,
  };
}

export function validateProfile(draft: Draft): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of ["display_name", "title"] as const) {
    const value = draft[field].trim();
    if (UNSAFE_TEXT.test(value)) errors[field] = "Remove line breaks and control characters.";
    else if (value.length > LIMITS[field])
      errors[field] = `This can be at most ${LIMITS[field]} characters.`;
  }
  return errors;
}

/** The server's field errors (`/display_name` …) beside their fields. */
function serverFieldErrors(problem: Problem): FieldErrors {
  const out: FieldErrors = {};
  for (const e of describeProblem(problem).fields) {
    const field = e.pointer.replace(/^\//, "");
    if (field === "display_name" || field === "title" || field === "time_zone")
      out[field] = "This value can’t be accepted.";
  }
  return out;
}

function ProfileForm({ me, onReload }: { me: Me; onReload: () => void }) {
  const initial = draftOf(me);
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Me | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  // The profile as last read or saved: its revision is sent as If-Match.
  const current = saved ?? me;
  const base = draftOf(current);
  const dirty =
    draft.display_name !== base.display_name ||
    draft.title !== base.title ||
    draft.time_zone !== base.time_zone;
  const zones = timeZoneOptions(current.time_zone);

  async function save(): Promise<boolean> {
    const errs = validateProfile(draft);
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      queueMicrotask(() => document.getElementById(`profile-${first}`)?.focus());
      return false;
    }
    setSaving(true);
    setProblem(null);
    const result = await updateMe(apiClient(), current.revision, profileChange(draft));
    setSaving(false);
    if (result.ok) {
      setSaved(result.data);
      setDraft(draftOf(result.data));
      return true;
    }
    const fieldErrors = serverFieldErrors(result.problem);
    if (Object.keys(fieldErrors).length) setErrors(fieldErrors);
    setProblem(result.problem);
    return false;
  }
  const discard = () => {
    setDraft(base);
    setErrors({});
    setProblem(null);
  };
  useUnsavedChanges(dirty, { label: "Profile", save, discard });

  const stale = problem !== null && describeProblem(problem).state === "reload";
  return (
    <SettingsGroup
      id="profile"
      title="Profile"
      description="How you appear to others in every organization."
    >
      {problem && stale ? (
        <Alert
          tone="warning"
          title="Your profile changed elsewhere"
          actions={
            <Button size="sm" variant="secondary" onClick={onReload}>
              Load the latest and discard mine
            </Button>
          }
        >
          It was saved from another tab or device after you opened it here, so your changes were not
          saved.
        </Alert>
      ) : problem && describeProblem(problem).state !== "fields" ? (
        <LiveProblem problem={problem} />
      ) : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
        className="sd-form"
      >
        {/* The name is read-only here, kept by the identity provider: a full-width row like the
            email's, not a cell of the field grid, where its text and button have no room. */}
        <Row
          label="Full name"
          hint={
            <>
              <span className="break-anywhere">{current.name ?? "Not given"}</span>. Kept by your
              identity provider.
            </>
          }
        >
          <AccountActionLink action="update_profile" />
        </Row>
        <div className="sd-fields">
          <TextField
            id="profile-display_name"
            label="Display name (optional)"
            hint="Used in greetings. Empty uses your full name."
            value={draft.display_name}
            error={errors.display_name}
            autoComplete="off"
            onChange={(e) => {
              setSaved(null);
              setDraft({ ...draft, display_name: e.target.value });
            }}
          />
          <TextField
            id="profile-title"
            label="Title (optional)"
            value={draft.title}
            error={errors.title}
            autoComplete="off"
            onChange={(e) => {
              setSaved(null);
              setDraft({ ...draft, title: e.target.value });
            }}
          />
          <SelectField
            id="profile-time_zone"
            label="Time zone"
            value={draft.time_zone}
            error={errors.time_zone}
            onChange={(e) => {
              setSaved(null);
              setDraft({ ...draft, time_zone: e.target.value });
            }}
          >
            <option value="">Not set</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="sd-savebar" data-dirty={dirty || undefined}>
          <span className="sd-savebar-status" role="status" aria-live="polite">
            {saving ? (
              "Saving…"
            ) : saved && !dirty ? (
              <span className="tone-success">Profile saved.</span>
            ) : dirty ? (
              "Unsaved changes"
            ) : (
              "No unsaved changes"
            )}
          </span>
          <Button variant="ghost" disabled={!dirty || saving} onClick={discard}>
            Discard
          </Button>
          <Button type="submit" variant="primary" disabled={!dirty || saving}>
            Save profile
          </Button>
        </div>
      </form>
    </SettingsGroup>
  );
}

function IdentityRows({ me }: { me: Me }) {
  return (
    <>
      <Row
        label="Email"
        hint={
          me.email ? (
            <>
              <span className="break-anywhere">{me.email}</span> ·{" "}
              {me.email_verified ? "confirmed" : "not confirmed yet"}. Changed at your identity
              provider.
            </>
          ) : (
            "No address is known. Add one at your identity provider."
          )
        }
      >
        <AccountActionLink action="update_email" />
      </Row>
      <Row
        label="Password"
        hint="Changed at your identity provider. AgentForge never sees your password."
      >
        <AccountActionLink action="update_password" />
      </Row>
    </>
  );
}

/* Organizations and invitations -------------------------------------------------------------- */

/** Where to go after leaving the organization whose page is open: its pages no longer open. */
export const AFTER_LEAVING_CURRENT = "/auth/select-organization";

function OrganizationsGroup() {
  const [orgs, reloadOrgs] = useRead(() => listMyOrganizations(apiClient()));
  const [invites, reloadInvites] = useRead(() => listMyInvitations(apiClient()));
  const [joined, setJoined] = useState<string | null>(null);
  const [left, setLeft] = useState<string | null>(null);
  const current = useCurrentLiveOrganization();
  const router = useRouter();
  const now = useNow();
  const onLeft = (m: Membership) => {
    if (current?.id === m.id) {
      router.replace(AFTER_LEAVING_CURRENT);
      return;
    }
    setJoined(null);
    setLeft(m.name);
    reloadOrgs();
  };
  return (
    <SettingsGroup
      id="organizations"
      title="Organizations"
      description="Data never crosses organizations; switching shows only the one you choose."
    >
      {joined ? (
        <Alert tone="success" title={`You joined ${joined}`}>
          It is now in your list of organizations.
        </Alert>
      ) : null}
      {left ? (
        <Alert tone="success" title={`You left ${left}`}>
          It is no longer in your list. An owner has to invite you again to return.
        </Alert>
      ) : null}
      {orgs.state === "loading" ? (
        <Loading what="your organizations" />
      ) : orgs.state === "failed" ? (
        <LiveProblem problem={orgs.problem} retryAfter={orgs.retryAfter} onRetry={reloadOrgs} />
      ) : orgs.data.data.length === 0 ? (
        <p className="sd-empty">You don’t belong to an organization yet.</p>
      ) : (
        <ul className="sd-list">
          {orgs.data.data.map((m) => (
            <OrganizationRow key={m.id} membership={m} now={now} onLeft={() => onLeft(m)} />
          ))}
        </ul>
      )}
      {orgs.state === "done" && orgs.data.nextCursor ? (
        <p className="sd-footnote">
          Only your first {orgs.data.data.length} organizations are shown.
        </p>
      ) : null}
      <h5 className="sd-subtitle">Invitations for you</h5>
      {invites.state === "loading" ? (
        <Loading what="your invitations" />
      ) : invites.state === "failed" ? (
        <LiveProblem
          problem={invites.problem}
          retryAfter={invites.retryAfter}
          onRetry={reloadInvites}
        />
      ) : invites.data.data.length === 0 ? (
        <p className="sd-empty">No pending invitations.</p>
      ) : (
        <ul className="sd-list">
          {invites.data.data.map((i) => (
            <InvitationRow
              key={i.id}
              invitation={i}
              now={now}
              onAnswered={(accepted) => {
                if (accepted) {
                  setLeft(null);
                  setJoined(i.organization_name);
                  reloadOrgs();
                }
                reloadInvites();
              }}
            />
          ))}
        </ul>
      )}
    </SettingsGroup>
  );
}

function OrganizationRow({
  membership: m,
  now,
  onLeft,
}: {
  membership: Membership;
  now: string;
  onLeft: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const personal = m.governance === "personal";
  const leave = async () => {
    setBusy(true);
    const result = await leaveOrganization(apiClient(), m.id);
    setBusy(false);
    if (result.ok) onLeft();
    else setProblem(result.problem);
  };
  return (
    <li className="sd-list-row">
      <div className="sd-list-main">
        <Avatar name={m.name} size="sm" />
        <div className="min-w-0">
          <span className="sd-row-label">
            {m.name} {personal ? <Badge tone="info">Personal</Badge> : null}{" "}
            {m.status !== "active" ? (
              <Badge tone="danger">{ORG_STATUS_LABELS[m.status]}</Badge>
            ) : null}
          </span>
          <p className="sd-row-hint">
            {personal ? "Only you" : ORG_ROLE_LABELS[m.role]} · joined{" "}
            <Time iso={m.joined_at} now={now} />
          </p>
        </div>
      </div>
      <div className="sd-list-actions">
        {personal ? (
          <span className="text-xs subtle">Stays with your account</span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setProblem(null);
              setConfirm(true);
            }}
          >
            <LogOut size={14} aria-hidden="true" /> Leave
            <span className="af-sr-only"> {m.name}</span>
          </Button>
        )}
      </div>
      {confirm ? (
        <InlineConfirm
          title={`Leave ${m.name}?`}
          confirmLabel="Leave"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            void leave();
          }}
        >
          You lose access at once. An owner has to invite you again to return.
        </InlineConfirm>
      ) : null}
      {problem ? <LiveProblem problem={problem} /> : null}
    </li>
  );
}

function InvitationRow({
  invitation: i,
  now,
  onAnswered,
}: {
  invitation: InvitationOffer;
  now: string;
  onAnswered: (accepted: boolean) => void;
}) {
  const [confirmDecline, setConfirmDecline] = useState(false);
  const { busy, problem, answer } = useInvitationDecision(i.id, (joined) =>
    onAnswered(joined !== null),
  );
  return (
    <li className="sd-list-row">
      <div className="sd-list-main">
        <Avatar name={i.organization_name} size="sm" />
        <div className="min-w-0">
          <span className="sd-row-label">{i.organization_name}</span>
          <p className="sd-row-hint">
            As {ORG_ROLE_LABELS[i.role]}
            {i.inviter_name ? <> · from {i.inviter_name}</> : null} · expires{" "}
            <Time iso={i.expires_at} now={now} />
          </p>
        </div>
      </div>
      <div className="sd-list-actions">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmDecline(true)}>
          Decline<span className="af-sr-only"> the invitation to {i.organization_name}</span>
        </Button>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void answer("accept")}>
          Accept<span className="af-sr-only"> the invitation to {i.organization_name}</span>
        </Button>
      </div>
      {confirmDecline ? (
        <InlineConfirm
          title={`Decline the invitation to ${i.organization_name}?`}
          confirmLabel="Decline"
          danger
          onCancel={() => setConfirmDecline(false)}
          onConfirm={() => {
            setConfirmDecline(false);
            void answer("decline");
          }}
        >
          The invitation can’t be used afterwards. An owner can invite you again.
        </InlineConfirm>
      ) : null}
      {problem ? <LiveProblem problem={problem} /> : null}
    </li>
  );
}
