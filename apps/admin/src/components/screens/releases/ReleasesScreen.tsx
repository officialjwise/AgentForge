"use client";

import { ArrowUpRight, KeyRound, PackageCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Panel, PanelBody, PanelHeader } from "@agentforge/ui/react";
import { decideInitiate } from "@/domain/decide";
import { actions, actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { useActionDialog } from "../../ui/ActionDialog";
import { CopyValue } from "../../ui/CopyValue";
import { DataGrid, type GridColumn } from "../../ui/DataGrid";
import { GuardedButton } from "../../ui/Guarded";
import { toastOutcome } from "../../ui/Toaster";
import { ClassChip, PageHeader, RowRef, ServiceNotice, StateBadge } from "../../ui/kit";
import { RecentAudit } from "../common";
import { displayValue } from "../config/ConfigList";

type Release = PreviewState["releases"][number];
const CHANNELS = ["stable", "preview", "nightly"] as const;

export function ReleasesScreen() {
  const s = usePreviewState();
  const params = useSearchParams();
  const dlg = useActionDialog();
  if (!s) return null;
  const me = actorOf(s);
  const promote = decideInitiate(me, 40);
  const revoke = decideInitiate(me, 41);
  const selected = s.releases.find((r) => r.id === params.get("release")) ?? null;
  const pendingFor = (id: string) =>
    s.approvals.find(
      (a) =>
        a.kind === "release_promotion" &&
        a.ref?.releaseId === id &&
        (a.state === "proposed" || a.state === "cooling_off"),
    );

  const openPromote = (r: Release) =>
    dlg.open({
      title: `Promote ${r.version} to stable`,
      cls: "B",
      row: 40,
      summary:
        "Promotion to a stable channel needs a second person. It changes release metadata only; no signed artifact exists until 14D.",
      change: [{ field: "Channel", before: r.channel, after: "stable" }],
      confirmLabel: "Propose promotion",
      run: (reason) =>
        actions.propose({
          kind: "release_promotion",
          row: 40,
          title: `Promote ${r.version} to stable`,
          summary: "Moves release metadata to the stable channel. Nothing is distributed.",
          reason,
          target: { kind: "release", id: r.id, label: r.version },
          change: [{ field: "Channel", before: r.channel, after: "stable" }],
          ref: { releaseId: r.id },
        }),
    });
  const openRevoke = (r: Release) =>
    dlg.open({
      title: `Revoke ${r.version}`,
      cls: "A",
      row: 41,
      destructive: true,
      summary:
        "Revocation is protective (class A): it takes effect at once and is reviewed afterwards. Clients refuse a revoked version once the update service exists (14D).",
      change: [{ field: "State", before: r.state, after: "revoked" }],
      confirmLabel: "Revoke release",
      run: (reason) => actions.revokeRelease(r.id, reason),
    });

  const columns: GridColumn<Release>[] = [
    {
      id: "version",
      header: "Version",
      sort: (r) => r.version,
      minWidth: "12rem",
      cell: (r) => (
        <Link
          href={`?release=${encodeURIComponent(r.id)}`}
          scroll={false}
          className="font-medium mono"
          aria-current={selected?.id === r.id ? "true" : undefined}
        >
          {r.version}
        </Link>
      ),
    },
    {
      id: "channel",
      header: "Channel",
      sort: (r) => r.channel,
      cell: (r) => <span className="chip">{r.channel}</span>,
    },
    {
      id: "state",
      header: "State",
      sort: (r) => r.state,
      cell: (r) => <StateBadge state={r.state} />,
    },
    { id: "rollout", header: "Rollout", cell: (r) => <span className="muted">{r.rollout}</span> },
    {
      id: "pending",
      header: "Pending",
      nowrap: true,
      cell: (r) => {
        const p = pendingFor(r.id);
        return p ? (
          <Link href={`/approvals/${p.id}`} className="mono">
            {p.id}
          </Link>
        ) : (
          <span className="subtle">—</span>
        );
      },
    },
    {
      id: "notes",
      header: "Notes",
      defaultHidden: true,
      cell: (r) => <span className="muted">{r.notes}</span>,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        panelId="releases"
        title="Releases"
        lede="Release metadata and channels. Promotion to stable needs a second person; revocation is protective."
      />
      <ServiceNotice panelId="releases" />

      <div className="kpis" role="list" aria-label="Current release per channel">
        {CHANNELS.map((c) => {
          const cur = s.releases.find((r) => r.channel === c && r.state === "current");
          return (
            <div className="kpi" role="listitem" key={c}>
              <span className="kpi-label">
                <PackageCheck size={14} aria-hidden="true" /> {c[0]!.toUpperCase() + c.slice(1)}{" "}
                channel
              </span>
              <span className="kpi-value mono" style={{ fontSize: "var(--af-text-base)" }}>
                {cur?.version ?? "none"}
              </span>
              <span className="kpi-note">
                {cur ? "current metadata, no artifact" : "no current release"}
              </span>
            </div>
          );
        })}
        <div className="kpi" role="listitem">
          <span className="kpi-label">Revoked</span>
          <span className="kpi-value">
            {s.releases.filter((r) => r.state === "revoked").length}
          </span>
          <span className="kpi-note">clients refuse once 14D exists</span>
        </div>
      </div>

      <div className="split">
        <Panel aria-labelledby="rel-list" className="panel-flush">
          <PanelHeader
            id="rel-list"
            title="Release records"
            description="Select a version to review and act on it."
          />
          <DataGrid
            caption="Release records"
            rows={s.releases}
            columns={columns}
            rowKey={(r) => r.id}
            searchText={(r) => `${r.version} ${r.channel} ${r.state} ${r.notes}`}
            searchPlaceholder="Search versions"
            filters={[
              {
                id: "channel",
                label: "Channel",
                options: CHANNELS.map((c) => ({ value: c, label: c })),
                test: (r, v) => r.channel === v,
              },
              {
                id: "state",
                label: "State",
                options: [
                  { value: "current", label: "current" },
                  { value: "superseded", label: "superseded" },
                  { value: "revoked", label: "revoked" },
                ],
                test: (r, v) => r.state === v,
              },
            ]}
            rowActions={(r) => [
              { label: "Open", href: `?release=${encodeURIComponent(r.id)}` },
              ...(r.state === "current" && r.channel !== "stable"
                ? [
                    {
                      label: promote.ok
                        ? "Propose promotion to stable"
                        : "Propose promotion (not permitted)",
                      onSelect: () =>
                        promote.ok
                          ? openPromote(r)
                          : toastOutcome(
                              actions.attempt(`Propose promotion of ${r.version}`, 40, r.version),
                              "Refused",
                            ),
                    },
                  ]
                : []),
              ...(r.state === "current"
                ? [
                    {
                      label: revoke.ok ? "Revoke" : "Revoke (not permitted)",
                      danger: true,
                      onSelect: () =>
                        revoke.ok
                          ? openRevoke(r)
                          : toastOutcome(
                              actions.attempt(`Revoke ${r.version}`, 41, r.version),
                              "Refused",
                            ),
                    },
                  ]
                : []),
            ]}
            rowTone={(r) => (r.state === "revoked" ? "danger" : undefined)}
            stateLabel="release records"
            empty={{
              title: "No release records",
              body: "Release metadata appears here once 14D publishes it.",
            }}
          />
        </Panel>

        <div className="stack">
          {selected ? (
            <ReleaseDetail
              s={s}
              r={selected}
              onPromote={openPromote}
              onRevoke={openRevoke}
              pendingId={pendingFor(selected.id)?.id}
            />
          ) : (
            <Panel aria-labelledby="rel-none">
              <PanelHeader id="rel-none" title="No release selected" />
              <PanelBody>
                <p className="muted">
                  Select a version to see its metadata, the actions your role holds and its history.
                </p>
              </PanelBody>
            </Panel>
          )}
          <Panel aria-labelledby="rel-keys">
            <PanelHeader
              id="rel-keys"
              title="Signing keys"
              description="Row 42, class D to read."
              actions={<ClassChip cls="D to read" />}
            />
            <PanelBody>
              <p className="muted" style={{ fontSize: "var(--af-text-sm)" }}>
                No role can read signing key material, in the console or anywhere else. The Security
                Administrator holds rotation only, through the signing service (12, 14D). The
                console shows key identifiers when that service exists.
              </p>
              <div style={{ marginTop: "0.75rem" }}>
                <GuardedButton
                  decision={{
                    ok: false,
                    code: "action_prohibited",
                    message: "Reading signing key material is prohibited for every role (row 42).",
                    row: 42,
                  }}
                  attempt={() =>
                    actions.attempt("Read signing key material", 42, "release signing key")
                  }
                  onAllowed={() => undefined}
                >
                  <KeyRound size={14} aria-hidden="true" /> Read key material
                </GuardedButton>
              </div>
            </PanelBody>
          </Panel>
          <Panel aria-labelledby="rel-flags">
            <PanelHeader
              id="rel-flags"
              title="Feature flags"
              description="Rows 43 and 44 live in the configuration registry."
            />
            <ul className="row-list">
              {s.config
                .filter((c) => c.key.startsWith("flags."))
                .map((c) => (
                  <li key={c.key}>
                    <Link href={`/configuration/${encodeURIComponent(c.key)}`} className="row-link">
                      <span className="mono truncate" style={{ flex: 1, minWidth: 0 }}>
                        {c.key}
                      </span>
                      <span className="subtle" style={{ fontSize: "var(--af-text-xs)" }}>
                        {displayValue(c)}
                      </span>
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
            </ul>
          </Panel>
        </div>
      </div>

      <RecentAudit
        s={s}
        title="Release activity"
        filter={(e) => e.row !== null && e.row >= 39 && e.row <= 44}
      />
      {dlg.element}
    </div>
  );
}

function ReleaseDetail({
  s,
  r,
  onPromote,
  onRevoke,
  pendingId,
}: {
  s: PreviewState;
  r: Release;
  onPromote: (r: Release) => void;
  onRevoke: (r: Release) => void;
  pendingId?: string;
}) {
  const me = actorOf(s);
  const promote = decideInitiate(me, 40);
  const revoke = decideInitiate(me, 41);
  return (
    <Panel aria-labelledby="rel-detail">
      <PanelHeader
        id="rel-detail"
        title={r.version}
        description="Release record (metadata only)"
        actions={<StateBadge state={r.state} />}
      />
      <PanelBody>
        <dl className="kv kv-tight">
          <dt>Identifier</dt>
          <dd>
            <CopyValue value={r.id} />
          </dd>
          <dt>Channel</dt>
          <dd>{r.channel}</dd>
          <dt>Rollout</dt>
          <dd>{r.rollout}</dd>
          <dt>Artifact</dt>
          <dd className="muted">None. Signed artifacts, checksums and SBOMs arrive with 14D.</dd>
          <dt>Notes</dt>
          <dd>{r.notes}</dd>
        </dl>
        <div className="actions" style={{ marginTop: "1rem", alignItems: "flex-start" }}>
          {r.state === "current" && r.channel !== "stable" ? (
            pendingId ? (
              <Link
                className="af-btn"
                data-variant="secondary"
                data-size="sm"
                href={`/approvals/${pendingId}`}
              >
                Promotion pending: {pendingId}
              </Link>
            ) : (
              <GuardedButton
                decision={promote}
                attempt={() => actions.attempt(`Propose promotion of ${r.version}`, 40, r.version)}
                onAllowed={() => onPromote(r)}
              >
                Propose promotion to stable
              </GuardedButton>
            )
          ) : null}
          {r.state === "current" ? (
            <GuardedButton
              variant="danger"
              decision={revoke}
              attempt={() => actions.attempt(`Revoke ${r.version}`, 41, r.version)}
              onAllowed={() => onRevoke(r)}
            >
              Revoke
            </GuardedButton>
          ) : null}
        </div>
        <p className="subtle" style={{ marginTop: "0.75rem", fontSize: "var(--af-text-xs)" }}>
          Promotion <RowRef row={40} /> · revocation <RowRef row={41} />
        </p>
      </PanelBody>
    </Panel>
  );
}
