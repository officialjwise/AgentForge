"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Panel,
  PanelBody,
  PanelHeader,
  Switch,
} from "@agentforge/ui/react";
import { Time } from "@/components/workspace/ui";
import { useOrgContext } from "@/preview/context";
import { usePlugins } from "@/preview/plugins";
import { useStore } from "@/preview/store";
import type { PluginApproval, PluginPolicy, RequestStatus } from "@/preview/plugin-types";
import { PluginMark } from "./PluginMark";
import { CONNECTION_LABELS } from "./shared";

const REQUEST_LABELS: Record<RequestStatus, string> = {
  pending: "Pending",
  granted: "Granted",
  denied: "Denied",
  revoked: "Revoked",
};
const REQUEST_TONES: Record<RequestStatus, "info" | "success" | "danger" | "neutral"> = {
  pending: "info",
  granted: "success",
  denied: "danger",
  revoked: "neutral",
};

/**
 * Managing plugins in a workspace. Personal connections and organization installations are kept
 * apart; owners and admins decide which providers members may connect, for which actions, teams
 * and projects, and answer access requests. A personal sign-in never grants a team anything.
 */
export function PluginManage() {
  const view = usePlugins();
  return <Manage key={view.orgId} />;
}

function Manage() {
  const ctx = useOrgContext();
  const view = usePlugins();
  const manage = ctx.can("integrations.manage");
  const personal = ctx.org?.governance === "personal";
  const me = ctx.data.currentUserId;
  const orgInstalls = view.slice.connections.filter((c) => c.owner === "organization");
  const mine = view.slice.connections.filter((c) => c.owner === "personal" && c.connectedBy === me);

  return (
    <div className="plugin-manage stack">
      <div className="plugin-back-row">
        <Link href={ctx.href("plugins")} className="plugin-back">
          <ArrowLeft size={16} aria-hidden="true" /> Plugins
        </Link>
      </div>
      <header>
        <h1 className="plugin-page-title">Manage plugins</h1>
        <p className="plugin-section-sub">
          {personal
            ? "Your personal workspace has only you. Every connection here is yours."
            : `Connections in ${ctx.org?.name}: the organization's installations, and your own personal connections. Other people's personal connections are theirs and are not shown.`}
        </p>
      </header>

      {!personal ? (
        <Panel aria-labelledby="org-installs-title">
          <PanelHeader
            id="org-installs-title"
            title="Organization installations"
            description="Used by members where the policy below allows. Only owners and admins change them."
          />
          <PanelBody>
            <ConnectionTable
              rows={orgInstalls}
              empty="No organization installations."
              caption="Connectors installed for the organization"
            />
          </PanelBody>
        </Panel>
      ) : null}

      <Panel aria-labelledby="my-conns-title">
        <PanelHeader
          id="my-conns-title"
          title={personal ? "Connections" : "Your personal connections"}
          description="Only you can use these. They give no one else access."
        />
        <PanelBody>
          <ConnectionTable
            rows={mine}
            empty="You have no personal connections here."
            caption="Connectors only you can use"
          />
        </PanelBody>
      </Panel>

      <Policy manage={manage} personal={personal} />
      {!personal ? <Requests manage={manage} /> : null}
      <Activity />
    </div>
  );
}

function ConnectionTable({
  rows,
  empty,
  caption,
}: {
  rows: ReturnType<typeof usePlugins>["slice"]["connections"];
  empty: string;
  caption: string;
}) {
  const ctx = useOrgContext();
  const view = usePlugins();
  if (!rows.length) return <p className="subtle text-sm">{empty}</p>;
  return (
    <DataTable caption={caption}>
      <thead>
        <tr>
          <th scope="col">Plugin</th>
          <th scope="col">Account</th>
          <th scope="col">State</th>
          <th scope="col">Last sync</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => {
          const l = view.listing(c.pluginId);
          return (
            <tr key={c.id}>
              <td>
                <Link
                  href={ctx.href(`plugins/${c.pluginId}#connections`)}
                  className="inline-flex items-center gap-2"
                >
                  {l ? <PluginMark listing={l} size={22} /> : null}
                  {l?.name ?? c.pluginId}
                </Link>
              </td>
              <td className="break-anywhere">{c.account}</td>
              <td>
                <Badge tone={c.status === "connected" && !c.paused ? "success" : "warning"}>
                  {c.paused ? "Turned off" : CONNECTION_LABELS[c.status]}
                </Badge>
              </td>
              <td>{c.lastSyncAt ? <Time iso={c.lastSyncAt} now={ctx.data.now} /> : "Never"}</td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}

function Policy({ manage, personal }: { manage: boolean; personal: boolean }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const { policy } = view.slice;
  const [adding, setAdding] = useState("");
  const addId = useId();
  const connectors = view.catalogue.filter((l) => l.kind === "connector");
  const unapproved = connectors.filter((l) => !policy.approved.some((a) => a.pluginId === l.id));
  const teams = ctx.scoped.teams;
  const projects = ctx.scoped.projects.filter((p) => p.status !== "archived");

  const flags: { key: keyof Omit<PluginPolicy, "approved">; label: string; help: string }[] = [
    {
      key: "allowUpload",
      label: "Uploaded plugins",
      help: "Plugins someone uploads. Each would be reviewed before anything in it runs.",
    },
    {
      key: "allowCustomConnectors",
      label: "Custom connectors",
      help: "Connectors that point at a server someone names.",
    },
    {
      key: "allowMarketplaces",
      label: "Other marketplaces",
      help: "Catalogues other than the AgentForge directory.",
    },
  ];

  const update = (a: PluginApproval, patch: Partial<PluginApproval>) =>
    view.store.setApproval(view.orgId, a.pluginId, { ...a, ...patch });

  return (
    <Panel aria-labelledby="policy-title" id="policy">
      <PanelHeader
        id="policy-title"
        title="Workspace policy"
        description={
          manage
            ? "Which connectors members may connect, what they may do, and for which teams and projects."
            : "Set by owners and admins. A connector that is not listed needs an access request."
        }
      />
      <PanelBody>
        <DataTable caption="Approved connectors">
          <thead>
            <tr>
              <th scope="col">Connector</th>
              <th scope="col">Actions</th>
              {!personal ? <th scope="col">Teams</th> : null}
              <th scope="col">Projects</th>
              {manage ? (
                <th scope="col">
                  <span className="af-sr-only">Remove</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {policy.approved.map((a) => {
              const l = view.listing(a.pluginId);
              const name = l?.name ?? a.pluginId;
              return (
                <tr key={a.pluginId}>
                  <td>{name}</td>
                  <td>
                    {manage ? (
                      <select
                        className="af-select"
                        aria-label={`${name}: actions allowed`}
                        value={a.actions}
                        onChange={(e) =>
                          update(a, { actions: e.target.value as PluginApproval["actions"] })
                        }
                      >
                        <option value="read">Read only</option>
                        <option value="read_write">Read and make reviewed changes</option>
                      </select>
                    ) : a.actions === "read" ? (
                      "Read only"
                    ) : (
                      "Read and make reviewed changes"
                    )}
                  </td>
                  {!personal ? (
                    <td>
                      {manage ? (
                        <select
                          className="af-select"
                          aria-label={`${name}: teams`}
                          value={a.teams === "all" ? "all" : (a.teams[0] ?? "all")}
                          onChange={(e) =>
                            update(a, {
                              teams: e.target.value === "all" ? "all" : [e.target.value],
                            })
                          }
                        >
                          <option value="all">All teams</option>
                          {teams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} only
                            </option>
                          ))}
                        </select>
                      ) : a.teams === "all" ? (
                        "All teams"
                      ) : (
                        a.teams
                          .map((id) => teams.find((t) => t.id === id)?.name ?? "A team")
                          .join(", ")
                      )}
                    </td>
                  ) : null}
                  <td>
                    {manage ? (
                      <select
                        className="af-select"
                        aria-label={`${name}: projects`}
                        value={a.projects === "all" ? "all" : (a.projects[0] ?? "all")}
                        onChange={(e) =>
                          update(a, {
                            projects: e.target.value === "all" ? "all" : [e.target.value],
                          })
                        }
                      >
                        <option value="all">All projects</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} only
                          </option>
                        ))}
                      </select>
                    ) : a.projects === "all" ? (
                      "All projects"
                    ) : (
                      a.projects
                        .map((id) => projects.find((p) => p.id === id)?.name ?? "A project")
                        .join(", ")
                    )}
                  </td>
                  {manage ? (
                    <td>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          view.store.setApproval(view.orgId, a.pluginId, null);
                          store.notify(
                            `${name} is no longer approved. Existing connections stay until someone disconnects them.`,
                            "info",
                          );
                        }}
                      >
                        Remove<span className="af-sr-only"> {name}</span>
                      </Button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </DataTable>
        {manage && unapproved.length ? (
          <form
            className="policy-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!adding) return;
              view.store.setApproval(view.orgId, adding, {
                pluginId: adding,
                actions: "read",
                teams: "all",
                projects: "all",
              });
              setAdding("");
            }}
          >
            <label htmlFor={addId} className="af-label">
              Approve another connector
            </label>
            <div className="policy-add-row">
              <select
                id={addId}
                className="af-select"
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
              >
                <option value="">Choose a connector</option>
                {unapproved.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <Button type="submit" size="sm" variant="secondary" disabled={!adding}>
                Approve, read only
              </Button>
            </div>
          </form>
        ) : null}
        <ul className="policy-flags">
          {flags.map((f) => (
            <li key={f.key}>
              <span>
                <span className="block font-medium">{f.label}</span>
                <span className="block subtle text-xs">{f.help}</span>
              </span>
              <Switch
                label={`Allow ${f.label.toLowerCase()}`}
                checked={policy[f.key]}
                disabled={!manage}
                onCheckedChange={(v) => view.store.setPolicyFlag(view.orgId, f.key, v)}
              />
            </li>
          ))}
        </ul>
        <p className="subtle text-xs">
          Allowing these does not make them available: none of them exists yet, and AgentForge runs
          no uploaded code.
        </p>
      </PanelBody>
    </Panel>
  );
}

function Requests({ manage }: { manage: boolean }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const store = useStore();
  const me = ctx.data.currentUserId;
  const [status, setStatus] = useState<RequestStatus | "all">("all");
  const visible = view.slice.requests
    .filter((r) => manage || r.requestedBy === me)
    .filter((r) => status === "all" || r.status === status);
  const decide = (id: string, d: "granted" | "denied" | "revoked") => {
    const r = view.store.decideRequest(view.orgId, id, d, me, ctx.data.now);
    if (r === "own_request")
      store.notify("You asked for this one: another owner or admin decides.", "warning");
    else if (r === "already_decided") store.notify("Someone already decided this request.", "info");
    else store.notify(`Request ${d} (simulated).`, "success");
  };
  return (
    <Panel aria-labelledby="requests-title">
      <PanelHeader
        id="requests-title"
        title="Access requests"
        description={
          manage
            ? "Members ask for connectors the policy does not allow yet."
            : "The requests you made."
        }
        actions={
          <select
            className="af-select"
            aria-label="Show requests"
            value={status}
            onChange={(e) => setStatus(e.target.value as RequestStatus | "all")}
          >
            <option value="all">All</option>
            {(Object.keys(REQUEST_LABELS) as RequestStatus[]).map((s) => (
              <option key={s} value={s}>
                {REQUEST_LABELS[s]}
              </option>
            ))}
          </select>
        }
      />
      <PanelBody>
        {visible.length ? (
          <ul className="request-list">
            {visible.map((r) => {
              const l = view.listing(r.pluginId);
              const own = r.requestedBy === me;
              return (
                <li key={r.id} className="request-row">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {ctx.userName(r.requestedBy)} asked for {l?.name ?? r.pluginId}{" "}
                      <span className="subtle text-xs">
                        <Time iso={r.at} now={ctx.data.now} />
                      </span>
                    </p>
                    <p className="muted text-sm break-anywhere">“{r.reason}”</p>
                    {r.decidedBy ? (
                      <p className="subtle text-xs">
                        {REQUEST_LABELS[r.status]} by {ctx.userName(r.decidedBy)}
                        {r.decidedAt ? (
                          <>
                            , <Time iso={r.decidedAt} now={ctx.data.now} />
                          </>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  <Badge tone={REQUEST_TONES[r.status]}>{REQUEST_LABELS[r.status]}</Badge>
                  {manage && r.status === "pending" && !own ? (
                    <span className="request-actions">
                      <Button size="sm" variant="secondary" onClick={() => decide(r.id, "granted")}>
                        Grant
                        <span className="af-sr-only">
                          {" "}
                          {l?.name} to {ctx.userName(r.requestedBy)}
                        </span>
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => decide(r.id, "denied")}>
                        Deny
                        <span className="af-sr-only">
                          {" "}
                          {l?.name} to {ctx.userName(r.requestedBy)}
                        </span>
                      </Button>
                    </span>
                  ) : null}
                  {manage && r.status === "pending" && own ? (
                    <span className="subtle text-xs">Another owner or admin decides</span>
                  ) : null}
                  {manage && r.status === "granted" && !own ? (
                    <Button size="sm" variant="ghost" onClick={() => decide(r.id, "revoked")}>
                      Revoke
                      <span className="af-sr-only">
                        {" "}
                        {l?.name} for {ctx.userName(r.requestedBy)}
                      </span>
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="subtle text-sm">
            No requests{status === "all" ? "" : ` that are ${REQUEST_LABELS[status].toLowerCase()}`}
            .
          </p>
        )}
      </PanelBody>
    </Panel>
  );
}

function Activity() {
  const ctx = useOrgContext();
  const view = usePlugins();
  const rows = view.slice.activity;
  return (
    <Panel aria-labelledby="plugin-activity-title">
      <PanelHeader
        id="plugin-activity-title"
        title="Activity"
        description="Receipts are redacted: enough to match the provider's record, never its content."
      />
      <PanelBody>
        {rows.length ? (
          <DataTable caption="Plugin activity">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What</th>
                <th scope="col">Receipt</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Time iso={a.at} now={ctx.data.now} />
                  </td>
                  <td>{a.actor}</td>
                  <td className="break-anywhere">{a.summary}</td>
                  <td className="af-mono">{a.receipt}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <Alert tone="info" title="Nothing yet">
            Connections, reviewed sends and request decisions appear here.
          </Alert>
        )}
      </PanelBody>
    </Panel>
  );
}
