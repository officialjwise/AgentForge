"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Copy,
  FileText,
  MoreHorizontal,
  Server,
  Share,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Alert, Badge, Button, Dialog, EmptyState, TextAreaField } from "@agentforge/ui/react";
import { MenuButton, type MenuItem } from "@/components/workspace/Menu";
import { Time } from "@/components/workspace/ui";
import { useOrgContext } from "@/preview/context";
import { usePlugins, type PluginView } from "@/preview/plugins";
import { useStore } from "@/preview/store";
import { CATEGORY_LABELS, type PluginConnection, type PluginListing } from "@/preview/plugin-types";
import { PluginMark, VerifiedMark, byPublisher } from "./PluginMark";
import {
  CONNECTION_LABELS,
  DirectoryRow,
  StateBadge,
  returnFor,
  rowState,
  sortConnections,
  useOffline,
} from "./shared";

const TOOL_PREVIEW = 4;

export function PluginDetail({ params }: { params: Record<string, string> }) {
  const view = usePlugins();
  const listing = view.listing(params.plugin ?? "");
  const ctx = useOrgContext();
  if (!listing)
    return (
      <EmptyState title="Plugin not found" headingLevel={1}>
        No plugin with this address is listed.{" "}
        <Link href={ctx.href("plugins/directory")}>Open the directory</Link>
      </EmptyState>
    );
  return <Detail key={`${view.orgId}:${listing.id}`} listing={listing} />;
}

function Detail({ listing }: { listing: PluginListing }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const router = useRouter();
  const offline = useOffline();
  const state = rowState(view, listing);
  const [tab, setTab] = useState<"overview" | "files">("overview");
  const [localWarning, setLocalWarning] = useState(false);
  const tabsId = useId();
  const back = returnFor(view.orgId)?.href ?? ctx.href("plugins");
  const conns = sortConnections(view.connectionsFor(listing.id));

  function share() {
    // The listing, never the workspace: no organization address, account or connection state.
    const text = `${listing.name}: ${listing.summary}. An AgentForge plugin${listing.publisher ? ` by ${listing.publisher}` : ""}.`;
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    store.notify(
      "Copied the listing's name and description. It contains no account or workspace details.",
      "success",
    );
  }

  function add() {
    if (listing.runsCode) setLocalWarning(true);
    else {
      view.store.addPlugin(view.orgId, listing.id, ctx.data.now);
      store.notify(`${listing.name} is in your plugins. It grants no new permission.`, "success");
    }
  }

  const connect = () => router.push(ctx.href(`plugins/${listing.id}/connect`));
  let primary: { label: string; run: () => void } | null = null;
  if (listing.availability === "planned") primary = null;
  else if (state === "attention") primary = { label: "Reconnect", run: connect };
  else if (state === "restricted")
    // Once asked, the request section says so and the button has nothing left to do.
    primary = view.pendingRequest(listing.id)
      ? null
      : { label: "Request access", run: () => document.getElementById("request-access")?.focus() };
  else if (listing.kind === "skill" && state === "not_connected")
    primary = { label: "Add", run: add };
  else if (listing.kind === "connector" && state === "not_connected")
    primary = { label: "Connect", run: connect };

  const menu: MenuItem[] = [
    ...(conns.length
      ? [{ type: "link", href: "#connections", label: "Manage connections" } as MenuItem]
      : []),
    ...(view.slice.added.some((a) => a.pluginId === listing.id)
      ? [
          {
            type: "action",
            label: "Remove from your plugins",
            onSelect: () => view.store.removePlugin(view.orgId, listing.id),
          } as MenuItem,
        ]
      : []),
    { type: "link", href: ctx.href("plugins/directory"), label: "Open the directory" },
  ];

  const rail = <Rail listing={listing} />;

  return (
    <article className="plugin-detail" aria-labelledby="plugin-title">
      <div className="plugin-back-row">
        <Link href={back} className="plugin-back">
          <ArrowLeft size={16} aria-hidden="true" /> Plugins
        </Link>
      </div>
      <header className="plugin-detail-head">
        <PluginMark listing={listing} size={52} />
        <div className="plugin-detail-heading">
          <h1 id="plugin-title" className="plugin-detail-title">
            {listing.name}
            {listing.verification ? <VerifiedMark source={listing.verification.source} /> : null}
          </h1>
          <p className="plugin-detail-sub">
            {byPublisher(listing)}
            <span aria-hidden="true"> · </span>
            {listing.summary}
          </p>
          <p className="plugin-detail-state">
            <StateBadge state={state} />
            {listing.plannedNote ? (
              <span className="subtle text-sm">{listing.plannedNote}</span>
            ) : null}
          </p>
        </div>
        <div className="plugin-detail-actions">
          <button
            type="button"
            className="icon-button"
            aria-label="Share listing"
            data-tip="Share listing"
            onClick={share}
          >
            <Share size={18} aria-hidden="true" />
          </button>
          <MenuButton
            className="icon-button"
            label={`More for ${listing.name}`}
            items={menu}
            align="end"
          >
            <MoreHorizontal size={18} aria-hidden="true" />
          </MenuButton>
          {primary ? (
            <Button
              variant="primary"
              size="sm"
              disabled={offline && primary.label !== "Request access"}
              onClick={primary.run}
            >
              {primary.label}
            </Button>
          ) : null}
        </div>
      </header>

      {listing.files ? (
        <div
          role="tablist"
          aria-label={`${listing.name} sections`}
          className="plugin-tabs"
          id={tabsId}
        >
          {(["overview", "files"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`${tabsId}-${t}`}
              aria-selected={tab === t}
              aria-controls={`${tabsId}-${t}-panel`}
              tabIndex={tab === t ? 0 : -1}
              className="plugin-tab"
              onClick={() => setTab(t)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  const next = t === "overview" ? "files" : "overview";
                  setTab(next);
                  document.getElementById(`${tabsId}-${next}`)?.focus();
                }
              }}
            >
              {t === "overview" ? "Overview" : "Files"}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "files" && listing.files ? (
        <div
          role="tabpanel"
          id={`${tabsId}-files-panel`}
          aria-labelledby={`${tabsId}-files`}
          className="plugin-detail-body"
        >
          <div className="plugin-detail-top">
            <ul className="plugin-file-list" aria-label="Files">
              {listing.files.map((f) => (
                <li key={f}>
                  <FileText size={16} aria-hidden="true" />
                  <span className="af-mono">{f}</span>
                </li>
              ))}
            </ul>
            <p className="plugin-note">
              File names only. AgentForge shows what a file contains after the plugin is reviewed.
            </p>
          </div>
          {rail}
        </div>
      ) : (
        <div
          className="plugin-detail-body"
          {...(listing.files
            ? {
                role: "tabpanel",
                id: `${tabsId}-overview-panel`,
                "aria-labelledby": `${tabsId}-overview`,
              }
            : {})}
        >
          <div className="plugin-detail-top">
            {listing.description.map((p) => (
              <p key={p} className="plugin-description">
                {p}
              </p>
            ))}
            <Examples listing={listing} />
          </div>
          {rail}
          <div className="plugin-detail-bottom">
            {listing.runsCode ? (
              <section aria-labelledby="local-title">
                <h2 id="local-title" className="plugin-section-title">
                  Local tool servers
                </h2>
                <div className="plugin-local-row">
                  <Server size={16} aria-hidden="true" />
                  <span className="font-medium">{listing.id}</span>
                  <span className="subtle">Would run on {listing.runsCode.where}</span>
                </div>
              </section>
            ) : null}
            {listing.kind === "connector" ? (
              <ConnectorCard listing={listing} conns={conns} offline={offline} />
            ) : null}
            {state === "restricted" || state === "requested" ? (
              <RequestAccess listing={listing} />
            ) : null}
            {listing.kind === "skill" ? (
              <p className="plugin-note">
                A skill is a set of instructions. Adding it gives agents a method, not access: it
                grants no permission and contacts no service.
              </p>
            ) : null}
            <TryIt listing={listing} />
            <Related listing={listing} offline={offline} />
          </div>
        </div>
      )}

      <Dialog
        open={localWarning}
        onClose={() => setLocalWarning(false)}
        titleId="local-warning-title"
        actions={
          <>
            <Button variant="secondary" onClick={() => setLocalWarning(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setLocalWarning(false);
                view.store.addPlugin(
                  view.orgId,
                  listing.id,
                  ctx.data.now,
                  "Its tool server needs the Forge CLI, which is not released.",
                );
                store.notify(
                  `${listing.name} was added and stays inactive. Nothing in it runs.`,
                  "info",
                );
              }}
            >
              Add, inactive
            </Button>
          </>
        }
      >
        <h2 id="local-warning-title" className="af-panel-title">
          This plugin includes a local tool server
        </h2>
        <div className="plugin-warning">
          <AlertTriangle size={18} aria-hidden="true" />
          <p>Where a session runs on your computer, its code could run there without asking.</p>
        </div>
        <p className="af-panel-description">
          {listing.name} includes a tool server that runs processes:{" "}
          <span className="af-mono">{listing.id}</span>. AgentForge does not run it: it stays
          inactive until the Forge CLI is released and your workspace allows local tools. It is not
          verified by AgentForge.
        </p>
        <p className="af-panel-description">Only add plugins from people you trust.</p>
      </Dialog>
    </article>
  );
}

function Examples({ listing }: { listing: PluginListing }) {
  if (!listing.examples.length) return null;
  return (
    <section aria-label="Examples" className="plugin-examples">
      {listing.examples.slice(0, 2).map((ex) => (
        <figure key={ex.prompt} className="plugin-example">
          <span className="plugin-example-tag">Illustrative example</span>
          <blockquote className="plugin-example-prompt">{ex.prompt}</blockquote>
          <div className="plugin-example-result" aria-label={`Result: ${ex.result.title}`}>
            <p className="plugin-example-result-title">{ex.result.title}</p>
            {ex.result.lines.map((l) => (
              <p key={l}>{l}</p>
            ))}
          </div>
        </figure>
      ))}
    </section>
  );
}

function Rail({ listing }: { listing: PluginListing }) {
  const writes = listing.tools.filter((t) => t.access === "write").length;
  const links = [
    ["Documentation", listing.links.docs],
    ["Support", listing.links.support],
    ["Privacy", listing.links.privacy],
  ].filter((x): x is [string, string] => Boolean(x[1]));
  return (
    <aside className="plugin-rail" aria-label="Access details">
      <dl>
        <div>
          <dt>Publisher</dt>
          <dd>
            {listing.publisher ??
              "Not decided yet: a first-party adapter or the provider's own supported server"}
            {listing.verification ? (
              <span className="block subtle text-xs">{listing.verification.source}</span>
            ) : (
              <span className="block subtle text-xs">Not verified: no review source is known</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Safety and access</dt>
          <dd>
            {listing.destinations.map((d) => (
              <span key={d} className="block">
                {listing.kind === "skill" && !listing.runsCode ? d : `Can send data to ${d}`}
              </span>
            ))}
            {writes ? (
              <span className="block">
                {writes} {writes === 1 ? "action changes" : "actions change"} things; you review
                each first
              </span>
            ) : listing.kind === "connector" ? (
              <span className="block">Reads only</span>
            ) : null}
            {listing.runsCode ? (
              <span className="block">Could run code on {listing.runsCode.where}</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt>Permissions</dt>
          <dd>
            {listing.scopes.length
              ? listing.scopes.map((s) => (
                  <span key={s.id} className="block">
                    {s.label}
                  </span>
                ))
              : "None"}
          </dd>
        </div>
        <div>
          <dt>Authorization</dt>
          <dd>
            {listing.signIn === "required"
              ? "Sign-in at the provider"
              : listing.signIn === "github_app"
                ? "GitHub App installation"
                : "No sign-in"}
          </dd>
        </div>
        <div>
          <dt>Category</dt>
          <dd>
            <span className="plugin-chip">{CATEGORY_LABELS[listing.category]}</span>
          </dd>
        </div>
        <div>
          <dt>Listed</dt>
          <dd>
            {new Date(listing.listedAt).toLocaleDateString("en-GB", {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            })}
          </dd>
        </div>
        <div>
          <dt>More information</dt>
          <dd>
            {links.length
              ? links.map(([label, href]) => (
                  <a key={label} href={href} className="block" rel="noreferrer">
                    {label}
                  </a>
                ))
              : "Documentation, support and privacy links are not provided yet."}
          </dd>
        </div>
      </dl>
    </aside>
  );
}

function ConnectorCard({
  listing,
  conns,
  offline,
}: {
  listing: PluginListing;
  conns: PluginConnection[];
  offline: boolean;
}) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const [open, setOpen] = useState(true);
  const [allTools, setAllTools] = useState(false);
  const bodyId = useId();
  const tools = allTools ? listing.tools : listing.tools.slice(0, TOOL_PREVIEW);
  const canConnect = listing.availability === "available" && view.mayConnect(listing.id);
  return (
    <section id="connections" aria-labelledby="connectors-title" className="plugin-section">
      <h2 id="connectors-title" className="plugin-section-title">
        Connectors
      </h2>
      <div className="connector-card">
        <button
          type="button"
          className="connector-card-head"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <PluginMark listing={listing} size={24} />
          <span className="flex-1 text-left font-medium">{listing.name}</span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="connector-chevron"
            data-open={open || undefined}
          />
        </button>
        {open ? (
          <div id={bodyId} className="connector-card-body">
            <dl className="connector-facts">
              {listing.endpoint ? (
                <div>
                  <dt>Connector address</dt>
                  <dd>
                    <span className="af-mono break-anywhere">{listing.endpoint}</span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Copy the connector address"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(listing.endpoint!)
                          .catch(() => undefined);
                        store.notify("Copied the connector address.", "success");
                      }}
                    >
                      <Copy size={15} aria-hidden="true" />
                    </button>
                  </dd>
                </div>
              ) : null}
              {listing.features.length ? (
                <div>
                  <dt>Features</dt>
                  <dd>{listing.features.join(", ")}</dd>
                </div>
              ) : null}
              <div>
                <dt>Tools</dt>
                <dd>
                  <ul className="connector-tools">
                    {tools.map((t) => (
                      <li key={t.name}>
                        <span className="af-mono">{t.name}</span>
                        <Badge tone={t.access === "write" ? "warning" : "neutral"}>
                          {t.access === "write" ? "Changes things" : "Reads"}
                        </Badge>
                        <span className="subtle text-xs">{t.description}</span>
                      </li>
                    ))}
                  </ul>
                  {listing.tools.length > TOOL_PREVIEW ? (
                    <button
                      type="button"
                      className="sd-text-button"
                      aria-expanded={allTools}
                      onClick={() => setAllTools(!allTools)}
                    >
                      {allTools ? "Show fewer" : `Show all ${listing.tools.length}`}
                    </button>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>Sign-in</dt>
                <dd>
                  {listing.signIn === "github_app"
                    ? "GitHub App installation"
                    : "Required, at the provider"}
                </dd>
              </div>
            </dl>
            <ul className="connection-list" aria-label={`${listing.name} connections`}>
              {conns.map((c) => (
                <ConnectionPanel key={c.id} listing={listing} connection={c} offline={offline} />
              ))}
              {!conns.length ? (
                <li className="connection-row">
                  <span className="font-medium">{listing.name}</span>
                  <Badge tone="warning">Not connected</Badge>
                  <span className="flex-1" />
                  {canConnect ? (
                    <Link
                      href={ctx.href(`plugins/${listing.id}/connect`)}
                      className="af-btn"
                      data-size="sm"
                      data-variant="secondary"
                      aria-disabled={offline || undefined}
                      onClick={blockWhenOffline(offline)}
                    >
                      Connect<span className="af-sr-only"> {listing.name}</span>
                    </Link>
                  ) : (
                    <span className="subtle text-sm">
                      {listing.availability === "planned" ? "Planned" : "Needs approval"}
                    </span>
                  )}
                </li>
              ) : null}
            </ul>
            {conns.length && listing.multiAccount && canConnect ? (
              <Link
                href={ctx.href(`plugins/${listing.id}/connect?another=1`)}
                className="af-btn"
                data-size="sm"
                data-variant="secondary"
                aria-disabled={offline || undefined}
                onClick={blockWhenOffline(offline)}
              >
                Add another account
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ConnectionPanel({
  listing,
  connection: c,
  offline,
}: {
  listing: PluginListing;
  connection: PluginConnection;
  offline: boolean;
}) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const [confirm, setConfirm] = useState(false);
  const [scopes, setScopes] = useState<string[]>(c.scopes);
  const titleId = useId();
  const mayChange =
    c.owner === "personal"
      ? c.connectedBy === ctx.data.currentUserId
      : ctx.can("integrations.manage");
  const narrowed = scopes.length < c.scopes.length;
  const attention = c.status === "expired" || c.status === "error";
  return (
    <li className="connection-panel" aria-labelledby={titleId}>
      <div className="connection-row">
        <span id={titleId} className="font-medium break-anywhere">
          {c.account}
        </span>
        <Badge tone={attention ? "warning" : c.paused ? "neutral" : "success"}>
          {c.paused ? "Turned off" : CONNECTION_LABELS[c.status]}
        </Badge>
        <span className="subtle text-xs">
          {c.owner === "organization" ? "Organization installation" : "Personal: only you"}
        </span>
      </div>
      {c.failure ? (
        <Alert tone="warning" title="This connection needs attention">
          {c.failure}
        </Alert>
      ) : null}
      <dl className="connection-facts">
        <div>
          <dt>Connected by</dt>
          <dd>
            {ctx.userName(c.connectedBy)}, <Time iso={c.connectedAt} now={ctx.data.now} />
          </dd>
        </div>
        <div>
          <dt>Last sync</dt>
          <dd>{c.lastSyncAt ? <Time iso={c.lastSyncAt} now={ctx.data.now} /> : "Never"}</dd>
        </div>
        <div>
          <dt>Resources</dt>
          <dd>{c.resources.join(", ")}</dd>
        </div>
        <div>
          <dt>Data shared</dt>
          <dd>{listing.destinations.join(", ")}</dd>
        </div>
        {c.pendingReminders ? (
          <div>
            <dt>Reminders</dt>
            <dd>
              {c.pendingReminders} pending. Disconnecting stops them: they will not be delivered.
            </dd>
          </div>
        ) : null}
      </dl>
      <fieldset className="connection-scopes" disabled={!mayChange}>
        <legend className="af-label">Access granted</legend>
        {listing.scopes
          .filter((s) => c.scopes.includes(s.id))
          .map((s) => (
            <label key={s.id} className="connection-scope">
              <input
                type="checkbox"
                checked={scopes.includes(s.id)}
                onChange={(e) =>
                  setScopes(e.target.checked ? [...scopes, s.id] : scopes.filter((x) => x !== s.id))
                }
              />
              <span>{s.label}</span>
              {s.access === "write" ? <span className="subtle text-xs">changes things</span> : null}
            </label>
          ))}
        <p className="subtle text-xs">
          You can narrow access here. Wider access needs a new sign-in at the provider.
        </p>
      </fieldset>
      {mayChange ? (
        <div className="connection-actions">
          {narrowed ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                view.store.narrowScopes(view.orgId, c.id, scopes);
                store.notify(
                  "Access narrowed (simulated). Agents lose the removed access at once.",
                  "success",
                );
              }}
            >
              Save narrower access
            </Button>
          ) : null}
          {attention ? (
            <Link
              href={ctx.href(
                `plugins/${listing.id}/connect?account=${encodeURIComponent(c.account)}`,
              )}
              className="af-btn"
              data-size="sm"
              data-variant="primary"
              aria-disabled={offline || undefined}
              onClick={blockWhenOffline(offline)}
            >
              Reconnect<span className="af-sr-only"> {c.account}</span>
            </Link>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => view.store.setPaused(view.orgId, c.id, !c.paused)}
          >
            {c.paused ? "Turn on" : "Turn off"}
            <span className="af-sr-only"> {c.account}</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-danger"
            onClick={() => setConfirm(true)}
          >
            Disconnect…<span className="af-sr-only"> {c.account}</span>
          </Button>
        </div>
      ) : (
        <p className="subtle text-sm">
          {c.owner === "organization"
            ? "Managed by your organization's owners and admins."
            : "Only the person who connected it can change it."}
        </p>
      )}
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        titleId={`${titleId}-confirm`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirm(false);
                view.store.disconnect(
                  view.orgId,
                  c.id,
                  ctx.userName(ctx.data.currentUserId),
                  ctx.data.now,
                );
                store.notify(
                  `Disconnected ${c.account} (simulated). No provider call was made.`,
                  "info",
                );
              }}
            >
              Disconnect
            </Button>
          </>
        }
      >
        <h2 id={`${titleId}-confirm`} className="af-panel-title">
          Disconnect {c.account}?
        </h2>
        <ul className="dialog-list">
          <li>Agents lose access to {listing.name} through this account at once.</li>
          {c.pendingReminders ? (
            <li>{c.pendingReminders} pending reminders will not be delivered.</li>
          ) : null}
          <li>What was already sent stays at the provider.</li>
          <li>The activity history keeps its redacted receipts.</li>
          {c.owner === "organization" ? (
            <li>Everyone in {ctx.org?.name} who used it loses it too.</li>
          ) : null}
        </ul>
      </Dialog>
    </li>
  );
}

function RequestAccess({ listing }: { listing: PluginListing }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const [reason, setReason] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const pending = view.pendingRequest(listing.id);
  const error =
    submitted && reason.trim().length < 10 ? "Say in a sentence what you need it for." : undefined;
  if (pending)
    return (
      <Alert tone="info" title="Access requested">
        You asked <Time iso={pending.at} now={ctx.data.now} />. An owner or admin of {ctx.org?.name}{" "}
        decides; the answer appears here and in Manage plugins.
      </Alert>
    );
  return (
    <section aria-labelledby="request-title" className="plugin-section">
      <h2 id="request-title" className="plugin-section-title">
        Request access
      </h2>
      <p className="plugin-note">
        {ctx.org?.name} has not approved {listing.name} for members. Your own sign-in cannot grant
        it to you or to a team: an owner or admin decides.
      </p>
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(true);
          if (reason.trim().length < 10) return;
          view.store.requestAccess(
            view.orgId,
            listing.id,
            ctx.data.currentUserId,
            reason.trim(),
            ctx.data.now,
          );
          store.notify(
            "Access requested (simulated). Owners and admins see it in Manage plugins.",
            "success",
          );
        }}
      >
        <TextAreaField
          id="request-access"
          label="What do you need it for?"
          value={reason}
          error={error}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
        <div>
          <Button type="submit" variant="primary" size="sm">
            Send request
          </Button>
        </div>
      </form>
    </section>
  );
}

function TryIt({ listing }: { listing: PluginListing }) {
  const ctx = useOrgContext();
  if (!listing.tryIt.length || !ctx.can("tasks.create")) return null;
  return (
    <section aria-labelledby="try-title" className="plugin-section">
      <h2 id="try-title" className="plugin-section-title">
        Try it
      </h2>
      <p className="plugin-section-sub">
        Opens a new task with the words filled in. You can edit them; nothing runs until you start
        it.
      </p>
      <ul className="try-chips">
        {listing.tryIt.map((t) => (
          <li key={t}>
            <Link href={ctx.href(`tasks/new?prompt=${encodeURIComponent(t)}`)} className="try-chip">
              “{t}”
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A link styled as a button cannot be disabled; while offline it stays visible but goes nowhere. */
function blockWhenOffline(offline: boolean) {
  return offline ? (e: { preventDefault(): void }) => e.preventDefault() : undefined;
}

function Related({ listing, offline }: { listing: PluginListing; offline: boolean }) {
  const view: PluginView = usePlugins();
  const related = listing.related
    .map((id) => view.listing(id))
    .filter((x): x is PluginListing => Boolean(x));
  if (!related.length) return null;
  return (
    <section aria-labelledby="related-title" className="plugin-section">
      <h2 id="related-title" className="plugin-section-title">
        Related plugins
      </h2>
      <ul className="plugin-grid" aria-labelledby="related-title">
        {related.map((l) => (
          <DirectoryRow key={l.id} listing={l} offline={offline} />
        ))}
      </ul>
    </section>
  );
}
