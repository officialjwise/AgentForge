"use client";

import { Building2, UserRound } from "lucide-react";
import { useCallback, useMemo } from "react";
import { Alert } from "@agentforge/ui/react";
import type { Membership } from "@/api/account";
import { SettingsFrame } from "@/components/settings/SettingsFrame";
import { liveSectionAccess } from "@/lib/live-sections";
import { ORG_ROLE_LABELS } from "@/lib/roles";
import { sectionSearchEntries, type SettingsSectionId } from "@/lib/settings-sections";
import { LiveAccountPanel } from "./account";
import { LiveApiPanel } from "./api-access";
import { LiveAppearancePanel } from "./appearance";
import { LiveGeneralPanel } from "./general";
import { LiveLoginPanel } from "./login";
import { LiveOrganizationProvider } from "./organization";
import { LivePeoplePanel } from "./people";
import { useLiveSession } from "./shared";
import { LiveUsagePanel } from "./usage";

const ALL_ENTRIES = sectionSearchEntries();

/** People's groups that a personal workspace leaves out, having nobody to group or invite. */
const NOT_IN_PERSONAL = new Set(["section-teams", "section-invitations"]);

/**
 * Groups that the live app doesn't draw: General's workspace type and its conversion, its Always on
 * list, and API Access's key policy, which have no source on the server.
 */
const NOT_LIVE = new Set(["section-workspace-type", "section-always-on", "section-key-policy"]);

/**
 * What Settings search offers: the entries whose section opens here, less the groups a personal
 * workspace does not show.
 */
export function liveSearchIndex(organization: Membership | null) {
  const personal = organization?.governance === "personal";
  return ALL_ENTRIES.filter(
    (e) =>
      liveSectionAccess(e.sectionId, organization) === "open" &&
      !(e.target !== null && NOT_LIVE.has(e.target)) &&
      !(personal && e.target !== null && NOT_IN_PERSONAL.has(e.target)),
  );
}

function Panel({ id, item }: { id: SettingsSectionId; item: readonly string[] }) {
  switch (id) {
    case "account":
      return <LiveAccountPanel />;
    case "login":
      return <LiveLoginPanel />;
    case "appearance":
      return <LiveAppearancePanel />;
    case "notifications":
      return (
        <Alert tone="info" title="Planned">
          Choosing which updates reach you, by email and in the inbox, arrives with notifications.
        </Alert>
      );
    case "general":
      return <LiveGeneralPanel />;
    case "people":
      return <LivePeoplePanel item={item} />;
    case "usage":
      return <LiveUsagePanel />;
    case "api":
      return <LiveApiPanel />;
    default:
      return null;
  }
}

/**
 * The live app's Settings dialog: the shared frame with the person's own sections and, inside an
 * organization, the organization's sections that the live app has and the membership may read.
 * Outside an organization (`organization` null), the organization's sections say where they open.
 */
export function LiveSettingsDialog({ organization = null }: { organization?: Membership | null }) {
  const session = useLiveSession();
  const who = session.user.display_name || session.user.name || session.user.email;
  // Kept the same while the organization is, so the frame's search results are not recomputed on
  // every render.
  const canOpen = useCallback(
    (id: SettingsSectionId) => liveSectionAccess(id, organization) === "open",
    [organization],
  );
  const searchIndex = useMemo(() => liveSearchIndex(organization), [organization]);
  const frame = (
    <SettingsFrame
      canOpen={canOpen}
      searchIndex={searchIndex}
      searchHint={
        organization
          ? "Try “members”, “theme”, “password” or “time zone”."
          : "Try “theme”, “password”, “sessions” or “time zone”."
      }
      context={
        organization ? (
          <>
            <Building2 size={13} aria-hidden="true" /> {organization.name} ·{" "}
            {ORG_ROLE_LABELS[organization.role]}
          </>
        ) : (
          <>
            <UserRound size={13} aria-hidden="true" /> {who ?? "Your account"}
          </>
        )
      }
      scopeName={organization?.name ?? null}
      contentKey={`${session.user.id}:${organization?.id ?? "personal"}`}
      renderPanel={(id, item) => <Panel id={id} item={item} />}
      renderDenied={(section) => {
        const access = liveSectionAccess(section.id, organization);
        return (
          <div className="sd-denied" role="status">
            {access === "needs-organization" ? (
              <>
                <p className="sd-row-label">{section.label} belongs to an organization</p>
                <p className="sd-row-hint">
                  Open it from an organization’s page. Your own settings are available here.
                </p>
              </>
            ) : access === "no-access" && organization ? (
              <>
                <p className="sd-row-label">
                  You can’t open {section.label} in {organization.name}
                </p>
                <p className="sd-row-hint">
                  Your role doesn’t include it. Ask an owner or admin for access. Your other
                  settings are still available.
                </p>
              </>
            ) : (
              <>
                <p className="sd-row-label">{section.label} is planned</p>
                <p className="sd-row-hint">
                  It isn’t available in this app yet. Your own settings are available here.
                </p>
              </>
            )}
          </div>
        );
      }}
    />
  );
  return organization ? (
    <LiveOrganizationProvider membership={organization}>{frame}</LiveOrganizationProvider>
  ) : (
    frame
  );
}
