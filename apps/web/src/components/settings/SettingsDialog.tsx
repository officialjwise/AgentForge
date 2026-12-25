"use client";

import { Building2 } from "lucide-react";
import { useCallback } from "react";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import { buildSearchIndex, sectionById, type SettingsSectionId } from "@/preview/settings-nav";
import { SettingsFrame } from "./SettingsFrame";
import { ApiPanel, ModelsPanel } from "./panels/engineering";
import { AccountPanel, AppearancePanel, LoginPanel, NotificationsPanel } from "./panels/personal";
import { BillingPanel, UsagePanel } from "./panels/plan";
import { GeneralPanel, IntegrationsPanel, PeoplePanel } from "./panels/workspace";

const INDEX = buildSearchIndex();

function Panel({ id, item }: { id: SettingsSectionId; item: readonly string[] }) {
  switch (id) {
    case "account":
      return <AccountPanel />;
    case "login":
      return <LoginPanel />;
    case "appearance":
      return <AppearancePanel />;
    case "notifications":
      return <NotificationsPanel />;
    case "general":
      return <GeneralPanel />;
    case "people":
      return <PeoplePanel item={item} />;
    case "integrations":
      return <IntegrationsPanel item={item} />;
    case "usage":
      return <UsagePanel />;
    case "billing":
      return <BillingPanel item={item} />;
    case "models":
      return <ModelsPanel />;
    case "api":
      return <ApiPanel />;
  }
}

/** The preview's Settings dialog: the shared frame with the sample role's sections and panels. */
export function SettingsDialog() {
  const ctx = useOrgContext();
  // ctx.can is memoised with the context, so it changes only when the role or the data does.
  const can = ctx.can;
  const canOpen = useCallback(
    (id: SettingsSectionId) => {
      const s = sectionById(id)!;
      return s.capability === null || can(s.capability);
    },
    [can],
  );
  return (
    <SettingsFrame
      canOpen={canOpen}
      searchIndex={INDEX}
      searchHint="Try “invoice”, “theme”, “members” or a setting key such as tables.defaultPageSize."
      context={
        <>
          <Building2 size={13} aria-hidden="true" /> {ctx.org?.name} · {ROLE_LABELS[ctx.role]}
        </>
      }
      scopeName={ctx.org?.name ?? null}
      contentKey={ctx.slug}
      renderPanel={(id, item) => <Panel id={id} item={item} />}
      renderDenied={(section) => (
        <div className="sd-denied" role="status">
          <p className="sd-row-label">
            You can&apos;t open {section.label} as {ROLE_LABELS[ctx.role]}
          </p>
          <p className="sd-row-hint">
            {section.label} is available to roles with the “{sectionById(section.id)!.capability}”
            permission in {ctx.org?.name}. Ask an owner or admin for access. Your other settings are
            still available.
          </p>
        </div>
      )}
    />
  );
}
