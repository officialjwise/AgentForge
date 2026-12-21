"use client";

import { ROLES } from "@/domain/roles";
import { actorOf, usePreviewState, type PreviewState } from "@/preview/runtime";
import { PageHeader } from "../../ui/kit";
import { QueuePanel, RecentAudit } from "../common";
import { OwnerHome } from "./OwnerHome";

function RoleHome({ s }: { s: PreviewState }) {
  const me = actorOf(s);
  const role = ROLES[me.roles[0]!];
  return (
    <div className="stack">
      <PageHeader panelId="overview" title={`${role.label} overview`} lede={`${me.name}. ${role.purpose} Deliberately cannot: ${role.cannot}`} />
      <div className="split">
        <QueuePanel s={s} />
        <RecentAudit s={s} />
      </div>
    </div>
  );
}

export function HomeScreen() {
  const s = usePreviewState();
  if (!s) return null;
  switch (s.personaRole) {
    case "platform_owner":
      return <OwnerHome s={s} />;
    default:
      return <RoleHome s={s} />;
  }
}
