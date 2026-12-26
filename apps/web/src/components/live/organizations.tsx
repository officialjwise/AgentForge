"use client";

import { Building2, ChevronRight, PauseCircle, Plus, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent, type MouseEvent } from "react";
import { Alert, Badge, Button, Panel, PanelBody, TextField } from "@agentforge/ui/react";
import {
  getMe,
  listMyInvitations,
  listMyOrganizations,
  rememberOrganization,
  type InvitationOffer,
  type Me,
  type Membership,
} from "@/api/account";
import { apiClient, newIdempotencyKey } from "@/api/client";
import {
  createOrganization,
  ensurePersonalWorkspace,
  getOrganization,
  listNotices,
  SELECT_ORGANIZATION,
  type Notice,
  type Organization,
} from "@/api/organizations";
import { listProjects } from "@/api/projects";
import { Time } from "@/components/Time";
import { InlineConfirm } from "@/components/settings/InlineConfirm";
import { SettingsLink } from "@/components/settings/links";
import { ListRow } from "@/components/workspace/page-parts";
import {
  destinationFor,
  isReservedOrgSlug,
  suggestOrgSlug,
  validateOrganization,
  type OrganizationDraft,
  type OrganizationErrors,
} from "@/lib/org-address";
import { allows } from "@/lib/live-sections";
import { ORG_STATUS_LABELS, orgStatusNote } from "@/lib/org-status";
import { describeProblem, type Problem } from "@/lib/problems";
import { safeReturn, withReturn } from "@/lib/return-path";
import { ORG_ROLE_LABELS } from "@/lib/roles";
import { BackTo, Heading } from "./layout";
import { useLiveOrganization } from "./settings/organization";
import { SignedIn } from "./signed-in";
import {
  LiveProblem,
  useInvitationDecision,
  useLiveSession,
  useNow,
  useRead,
  type Loaded,
} from "./settings/shared";

/**
 * The live organization pages (3D-4): choosing one, creating one, the personal workspace, and an
 * organization's start page. The approved design of the preview, on the server's answers. Nothing
 * is created on the person's behalf, and the last choice only decides what opens first.
 */

function useReturnParam(): string | null {
  return safeReturn(useSearchParams().get("return"));
}

/**
 * Opens an organization: remembers it as the last one, then goes there. Remembering is a
 * convenience that gives no right, so its outcome never stops the organization from opening.
 */
function useOpenOrganization(me: Loaded<Me>, ret: string | null) {
  const router = useRouter();
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (org: { id: string; slug: string }) => {
    setOpening(org.id);
    if (me.state === "done") await rememberOrganization(apiClient(), me.data.revision, org.id);
    router.push(destinationFor(org.slug, ret));
  };
  return { opening, open };
}

/** A plain click opens through `open`; a click that asks for a new tab or window keeps the link. */
function plainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/* Choosing ------------------------------------------------------------------------------------ */

/** `/auth/select-organization` in the live app. */
export function LiveSelectOrganization() {
  return (
    <SignedIn panel="organization">
      <SelectOrganization />
    </SignedIn>
  );
}

function SelectOrganization() {
  const ret = useReturnParam();
  const session = useLiveSession();
  const [me] = useRead(() => getMe(apiClient()));
  const [orgs, reloadOrgs] = useRead(() => listMyOrganizations(apiClient(), null, 100));
  const [invites, reloadInvites] = useRead(() => listMyInvitations(apiClient()));
  const { opening, open } = useOpenOrganization(me, ret);
  const now = useNow();
  const mine = orgs.state === "done" ? orgs.data.data : [];
  const none = orgs.state === "done" && mine.length === 0;
  const hasPersonal = mine.some((m) => m.governance === "personal");
  const verified = session.user.email_verified;

  return (
    <>
      <Heading title={none ? "Choose where to work" : "Choose an organization"}>
        {none
          ? "Start with a personal workspace of your own, or create an organization for a team. Nothing is created until you choose."
          : "Each organization keeps its own projects, members and billing. You can switch at any time."}
      </Heading>
      {orgs.state === "loading" ? (
        <p className="auth-note" role="status">
          Loading your organizations…
        </p>
      ) : orgs.state === "failed" ? (
        <LiveProblem problem={orgs.problem} retryAfter={orgs.retryAfter} onRetry={reloadOrgs} />
      ) : mine.length ? (
        <>
          <ul className="org-rows" aria-label="Your organizations">
            {mine.map((m) =>
              isReservedOrgSlug(m.slug) ? (
                <ReservedAddressRow key={m.id} membership={m} />
              ) : (
                <li key={m.id}>
                  <Link
                    href={destinationFor(m.slug, ret)}
                    className="org-row"
                    aria-busy={opening === m.id || undefined}
                    onClick={(e) => {
                      if (!plainClick(e)) return;
                      e.preventDefault();
                      if (opening === null) void open(m);
                    }}
                  >
                    <OrgAvatar membership={m} />
                    <span className="org-row-text">
                      <span className="org-row-name">{m.name}</span>
                      <span className="org-row-meta">
                        {m.governance === "personal"
                          ? "Personal · only you"
                          : ORG_ROLE_LABELS[m.role]}
                        {orgStatusNote(m.status)}
                        {opening === m.id ? " · Opening…" : ""}
                      </span>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" className="org-row-chevron" />
                  </Link>
                </li>
              ),
            )}
          </ul>
          {orgs.data.nextCursor ? (
            <p className="auth-note">
              Only your first {mine.length} organizations are shown. Open another one by its
              address.
            </p>
          ) : null}
        </>
      ) : null}
      <InvitationsSection
        invites={invites}
        onRetry={reloadInvites}
        now={now}
        verified={verified}
        onJoined={(org) => void open(org)}
        onDeclined={reloadInvites}
      />
      <section className="org-section" aria-labelledby="org-start">
        <h2 id="org-start" className="org-section-title">
          {none ? "Start" : "Start something new"}
        </h2>
        <ul className="org-rows">
          {orgs.state === "done" && !hasPersonal ? (
            <PersonalWorkspaceRow verified={verified} onCreated={(org) => void open(org)} />
          ) : null}
          <li>
            <Link href={withReturn("/auth/create-organization", ret)} className="org-row">
              <span className="org-avatar" data-kind="organization" aria-hidden="true">
                <Building2 size={16} />
              </span>
              <span className="org-row-text">
                <span className="org-row-name">Create an organization</span>
                <span className="org-row-meta">
                  For a team: invite people, give them roles, share projects.
                </span>
              </span>
              <ChevronRight size={16} aria-hidden="true" className="org-row-chevron" />
            </Link>
          </li>
        </ul>
      </section>
    </>
  );
}

/**
 * An organization whose address the app now uses for a route of its own: its page cannot open at
 * that address, so the row is not a link and says why. It keeps its address until an owner changes
 * it; nothing is renamed on anyone's behalf.
 */
function ReservedAddressRow({ membership: m }: { membership: Membership }) {
  return (
    <li>
      <div className="org-row" data-static="">
        <OrgAvatar membership={m} />
        <span className="org-row-text">
          <span className="org-row-name">{m.name}</span>
          <span className="org-row-meta">
            Its address, {m.slug}, is now reserved, so it can’t open here until it has a new one.
          </span>
        </span>
      </div>
    </li>
  );
}

function OrgAvatar({ membership: m }: { membership: Membership }) {
  const personal = m.governance === "personal";
  return (
    <span className="org-avatar" data-kind={personal ? "personal" : undefined} aria-hidden="true">
      {personal ? <UserRound size={16} /> : m.name.slice(0, 1)}
    </span>
  );
}

/**
 * The personal workspace, created only when the person presses the button. It needs a confirmed
 * email address; the server refuses it otherwise, so the button says so before it is pressed.
 */
function PersonalWorkspaceRow({
  verified,
  onCreated,
}: {
  verified: boolean;
  onCreated: (org: Organization) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const create = async () => {
    setBusy(true);
    setProblem(null);
    const result = await ensurePersonalWorkspace(apiClient());
    if (result.ok) onCreated(result.data);
    else {
      setBusy(false);
      setProblem(result.problem);
    }
  };
  return (
    <li>
      <button
        type="button"
        className="org-row"
        onClick={() => void create()}
        disabled={!verified || busy}
        aria-describedby="org-personal-meta"
      >
        <span className="org-avatar" data-kind="personal" aria-hidden="true">
          <UserRound size={16} />
        </span>
        <span className="org-row-text">
          <span className="org-row-name">Create your personal workspace</span>
          <span id="org-personal-meta" className="org-row-meta">
            {!verified
              ? "Confirm your email address first. The link is in the message we sent you."
              : busy
                ? "Creating…"
                : "Only you work there; nobody can be invited. You can turn it into an organization later, for good."}
          </span>
        </span>
        <ChevronRight size={16} aria-hidden="true" className="org-row-chevron" />
      </button>
      {problem ? (
        <div className="org-row-problem">
          <LiveProblem problem={problem} />
        </div>
      ) : null}
    </li>
  );
}

function InvitationsSection({
  invites,
  onRetry,
  now,
  verified,
  onJoined,
  onDeclined,
}: {
  invites: Loaded<{ data: InvitationOffer[] }>;
  onRetry: () => void;
  now: string;
  verified: boolean;
  onJoined: (org: Organization) => void;
  onDeclined: () => void;
}) {
  if (invites.state === "loading") return null;
  if (invites.state === "failed") {
    return (
      <section className="org-section" aria-labelledby="org-invites">
        <h2 id="org-invites" className="org-section-title">
          Invitations
        </h2>
        <LiveProblem problem={invites.problem} retryAfter={invites.retryAfter} onRetry={onRetry} />
      </section>
    );
  }
  if (invites.data.data.length === 0) return null;
  return (
    <section className="org-section" aria-labelledby="org-invites">
      <h2 id="org-invites" className="org-section-title">
        Invitations
      </h2>
      {!verified ? (
        <Alert tone="warning" title="Confirm your email address first">
          An invitation can be accepted only from a confirmed address. Open the link in the message
          we sent you; the invitations stay valid until they expire.
        </Alert>
      ) : null}
      <ul className="org-rows">
        {invites.data.data.map((i) => (
          <InvitationOfferRow
            key={i.id}
            invitation={i}
            now={now}
            verified={verified}
            onJoined={onJoined}
            onDeclined={onDeclined}
          />
        ))}
      </ul>
    </section>
  );
}

function InvitationOfferRow({
  invitation: i,
  now,
  verified,
  onJoined,
  onDeclined,
}: {
  invitation: InvitationOffer;
  now: string;
  verified: boolean;
  onJoined: (org: Organization) => void;
  onDeclined: () => void;
}) {
  const [confirmDecline, setConfirmDecline] = useState(false);
  const { busy, problem, answer } = useInvitationDecision(i.id, (joined) =>
    joined ? onJoined(joined) : onDeclined(),
  );
  return (
    <li>
      <div className="org-row" data-static="">
        <span className="org-avatar" data-invite="" aria-hidden="true">
          {i.organization_name.slice(0, 1)}
        </span>
        <span className="org-row-text">
          <span className="org-row-name">{i.organization_name}</span>
          <span className="org-row-meta">
            As {ORG_ROLE_LABELS[i.role]}
            {i.inviter_name ? <> · from {i.inviter_name}</> : null} · expires{" "}
            <Time iso={i.expires_at} now={now} />
          </span>
        </span>
        <span className="org-row-actions">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmDecline(true)}>
            Decline<span className="af-sr-only"> the invitation to {i.organization_name}</span>
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !verified}
            onClick={() => void answer("accept")}
          >
            Accept<span className="af-sr-only"> the invitation to {i.organization_name}</span>
          </Button>
        </span>
      </div>
      {confirmDecline ? (
        <div className="org-row-problem">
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
        </div>
      ) : null}
      {problem ? (
        <div className="org-row-problem">
          <LiveProblem problem={problem} />
        </div>
      ) : null}
    </li>
  );
}

/* Creating ------------------------------------------------------------------------------------ */

/** `/auth/create-organization` in the live app. */
export function LiveCreateOrganization() {
  return (
    <SignedIn panel="organization">
      <CreateOrganization />
    </SignedIn>
  );
}

/** The server's refusals that belong beside a field; everything else is shown under the form. */
export function createOrganizationFieldErrors(problem: Problem): OrganizationErrors | null {
  if (problem.code === "resource.conflict")
    return {
      slug:
        problem.reason === "address_reserved"
          ? "This address is reserved. Choose another."
          : "This address is taken. Choose another.",
    };
  const fields = describeProblem(problem).fields;
  if (problem.code !== "request.validation_failed" || fields.length === 0) return null;
  const out: OrganizationErrors = {};
  for (const f of fields) {
    if (f.pointer === "/name") out.name = "This name can’t be accepted.";
    if (f.pointer === "/slug") out.slug = "This address can’t be accepted.";
  }
  return Object.keys(out).length ? out : null;
}

function CreateOrganization() {
  const ret = useReturnParam();
  const [me] = useRead(() => getMe(apiClient()));
  const { open } = useOpenOrganization(me, ret);
  const [draft, setDraft] = useState<OrganizationDraft>({ name: "", slug: "" });
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<OrganizationErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  // The key is kept while the same name and address are sent again, and replaced when they change:
  // the server refuses a key that comes back with a different request.
  const [attempt, setAttempt] = useState<{ body: string; key: string } | null>(null);
  const back = withReturn(SELECT_ORGANIZATION, ret);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    const found = validateOrganization(draft);
    setErrors(found);
    const first = (["name", "slug"] as const).find((f) => found[f]);
    if (first) {
      document.getElementById(`org-${first}`)?.focus();
      return;
    }
    const body = { name: draft.name.trim(), slug: draft.slug };
    const signature = JSON.stringify(body);
    const key = attempt?.body === signature ? attempt.key : newIdempotencyKey();
    setAttempt({ body: signature, key });
    setBusy(true);
    const result = await createOrganization(apiClient(), body, key);
    if (result.ok) {
      await open(result.data);
      return;
    }
    setBusy(false);
    const fieldErrors = createOrganizationFieldErrors(result.problem);
    if (fieldErrors) {
      setErrors(fieldErrors);
      const field = (["name", "slug"] as const).find((f) => fieldErrors[f]);
      if (field) document.getElementById(`org-${field}`)?.focus();
    } else setProblem(result.problem);
  }

  return (
    <>
      <BackTo href={back}>Organizations</BackTo>
      <Heading title="Create an organization">
        An organization holds projects, members and billing. You become its owner.
      </Heading>
      <form onSubmit={(e) => void onCreate(e)} noValidate className="auth-form">
        <TextField
          id="org-name"
          label="Organization name"
          value={draft.name}
          error={errors.name}
          autoComplete="organization"
          maxLength={200}
          onChange={(e) => {
            const name = e.target.value;
            setDraft((d) => ({ name, slug: slugEdited ? d.slug : suggestOrgSlug(name) }));
          }}
        />
        <TextField
          id="org-slug"
          label="Address"
          hint={`Your workspace will be at /${draft.slug || "your-name"}.`}
          mono
          value={draft.slug}
          error={errors.slug}
          autoComplete="off"
          maxLength={63}
          onChange={(e) => {
            const slug = e.target.value;
            setSlugEdited(true);
            setDraft((d) => ({ ...d, slug }));
          }}
        />
        {problem ? <LiveProblem problem={problem} /> : null}
        <div className="auth-actions-row">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Creating…" : "Create organization"}
          </Button>
          <Link className="af-btn" data-variant="ghost" href={back}>
            Cancel
          </Link>
        </div>
      </form>
    </>
  );
}

/* An organization's start page ------------------------------------------------------------------ */

/**
 * The same state for an organization that does not exist and one the person does not belong to, so
 * the page says nothing about other people's organizations.
 */
export function OrganizationNotFound() {
  return (
    <>
      <Heading icon={<Building2 size={18} />} title="Organization not found">
        There is no organization at this address that you can open.
      </Heading>
      <div className="auth-actions">
        <Link href={SELECT_ORGANIZATION} className="af-btn" data-variant="primary">
          Your organizations
        </Link>
      </div>
    </>
  );
}

const NOTICE_TONE: Record<Notice["kind"], "info" | "warning" | "danger"> = {
  announcement: "info",
  maintenance: "warning",
  incident: "danger",
};

/** State S3: the API refuses everything in a suspended organization, so nothing in it is read. */
export function OrganizationClosed({ membership: m }: { membership: Membership }) {
  return (
    <>
      <Heading
        icon={<PauseCircle size={18} />}
        title={
          m.status === "suspended"
            ? `${m.name} is suspended`
            : `${m.name} is scheduled for deletion`
        }
      >
        {m.status === "suspended"
          ? "Nothing in it can be opened or changed while it is suspended. Your other organizations are not affected."
          : "Nothing in it can be opened or changed any more. Your other organizations are not affected."}
      </Heading>
      <div className="auth-actions">
        <Link href={SELECT_ORGANIZATION} className="af-btn" data-variant="primary">
          Your organizations
        </Link>
      </div>
    </>
  );
}

/** How many active projects the start page lists. */
export const START_PROJECTS = 5;

/**
 * `/{org}` in the live app: the organization's start page, inside the workspace
 * (`LiveWorkspaceLayout` has read the membership). The approved Home, on the server's answers:
 * the organization's status and the platform's notices, then its projects, or the first steps when
 * it has none. Describing a task needs the agent runtime and is marked as planned.
 */
export function LiveOrganizationStart() {
  const m = useLiveOrganization();
  const [org, reloadOrg] = useRead(() => getOrganization(apiClient(), m.id));
  const [notices, reloadNotices] = useRead(() => listNotices(apiClient()));
  const [projects, reloadProjects] = useRead(() =>
    listProjects(apiClient(), m.id, { status: "active", limit: START_PROJECTS }),
  );
  const personal = m.governance === "personal";
  const mayCreate = allows(m, "project.create");
  const newProject = `/${m.slug}/projects/new`;
  return (
    <div className="home">
      <div className="home-hero">
        <h1 className="page-title home-title">{m.name}</h1>
        <p className="home-lede">
          {personal
            ? "Your personal workspace. Only you work here."
            : `Your role: ${ORG_ROLE_LABELS[m.role]}.`}
        </p>
      </div>
      {org.state === "failed" ? (
        <LiveProblem problem={org.problem} retryAfter={org.retryAfter} onRetry={reloadOrg} />
      ) : org.state === "done" && org.data.status !== "active" ? (
        <Alert tone="warning" title={ORG_STATUS_LABELS[org.data.status]}>
          This changed after the page opened. Reload to see what you can still do.
        </Alert>
      ) : null}
      {notices.state === "failed" ? (
        <LiveProblem
          problem={notices.problem}
          retryAfter={notices.retryAfter}
          onRetry={reloadNotices}
        />
      ) : notices.state === "done" ? (
        <>
          {notices.data.changes_paused ? (
            <Alert tone="warning" title="Changes are paused">
              You can still read everything. Changes are refused until the maintenance ends.
            </Alert>
          ) : null}
          {notices.data.notices.map((n) => (
            <Alert key={n.id} tone={NOTICE_TONE[n.kind]} title={n.title}>
              <span className="whitespace-pre-line">{n.message}</span>
            </Alert>
          ))}
        </>
      ) : null}
      {projects.state === "loading" ? (
        <p className="auth-note" role="status">
          Loading projects…
        </p>
      ) : projects.state === "failed" ? (
        <LiveProblem
          problem={projects.problem}
          retryAfter={projects.retryAfter}
          onRetry={reloadProjects}
        />
      ) : projects.data.data.length === 0 ? (
        <ol className="first-steps">
          <li>
            <span className="first-step-n">1</span>
            <div>
              <p className="font-medium">Create a project</p>
              <p className="muted text-sm">A name and an address. Takes a minute.</p>
            </div>
            {mayCreate ? (
              <Link href={newProject} className="af-btn" data-variant="primary">
                <Plus size={16} aria-hidden="true" /> New project
              </Link>
            ) : (
              <span className="text-sm subtle">An owner, admin or member can create one</span>
            )}
          </li>
          <li>
            <span className="first-step-n">2</span>
            <div>
              <p className="font-medium">
                Connect a repository <Badge tone="neutral">Planned</Badge>
              </p>
              <p className="muted text-sm">
                A new repository, one you already have, or none for now. Only the repositories you
                choose are read.
              </p>
            </div>
          </li>
          <li>
            <span className="first-step-n">3</span>
            <div>
              <p className="font-medium">
                Describe your first task <Badge tone="neutral">Planned</Badge>
              </p>
              <p className="muted text-sm">You approve the plan before anything is edited.</p>
            </div>
          </li>
        </ol>
      ) : (
        <Panel>
          <PanelBody>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-medium">Projects</h2>
              <Link href={`/${m.slug}/projects`} className="text-sm">
                All projects
              </Link>
            </div>
          </PanelBody>
          <ul className="row-list">
            {projects.data.data.map((p) => (
              <ListRow
                key={p.id}
                href={`/${m.slug}/projects/${p.slug}`}
                title={p.name}
                meta={<span className="af-mono break-anywhere">{p.slug}</span>}
              >
                {p.description ? (
                  <span className="clamp-2 muted text-sm">{p.description}</span>
                ) : null}
              </ListRow>
            ))}
          </ul>
        </Panel>
      )}
      <Alert tone="info" title="Planned">
        Describing a task, and the rest of the workspace, open here as their services arrive.
        People, and your own account, sign-in and appearance, are in Settings.
      </Alert>
      {allows(m, "member.read") ? (
        <div className="auth-actions">
          <SettingsLink to="people" className="af-btn" data-variant="secondary">
            People
          </SettingsLink>
        </div>
      ) : null}
    </div>
  );
}
