"use client";

import { UserRound } from "lucide-react";
import { Alert } from "@agentforge/ui/react";
import { SettingsFrame } from "@/components/settings/SettingsFrame";
import { sectionSearchEntries, type SettingsSectionId } from "@/lib/settings-sections";
import { LiveAccountPanel } from "./account";
import { LiveAppearancePanel } from "./appearance";
import { LiveLoginPanel } from "./login";
import { useLiveSession } from "./shared";

/**
 * The sections the live app opens without an organization: the person's own. The organization's
 * sections (General, People, Usage, Billing, Integrations, Models, API Access) open from an
 * organization's workspace, which this dialog does not yet sit in.
 */
const PERSONAL: ReadonlySet<SettingsSectionId> = new Set([
  "account",
  "login",
  "appearance",
  "notifications",
]);
const canOpen = (id: SettingsSectionId) => PERSONAL.has(id);
const INDEX = sectionSearchEntries().filter((e) => PERSONAL.has(e.sectionId));

function Panel({ id }: { id: SettingsSectionId }) {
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
    default:
      return null;
  }
}

/** The live app's Settings dialog: the shared frame with the person's own sections. */
export function LiveSettingsDialog() {
  const session = useLiveSession();
  const who = session.user.display_name || session.user.name || session.user.email;
  return (
    <SettingsFrame
      canOpen={canOpen}
      searchIndex={INDEX}
      searchHint="Try “theme”, “password”, “sessions” or “time zone”."
      context={
        <>
          <UserRound size={13} aria-hidden="true" /> {who ?? "Your account"}
        </>
      }
      scopeName={null}
      contentKey={session.user.id}
      renderPanel={(id) => <Panel id={id} />}
      renderDenied={(section) => (
        <div className="sd-denied" role="status">
          <p className="sd-row-label">{section.label} belongs to an organization</p>
          <p className="sd-row-hint">
            Planned: it opens from an organization’s workspace. Your own settings are available
            here.
          </p>
        </div>
      )}
    />
  );
}
