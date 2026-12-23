"use client";

import { usePreviewState } from "@/preview/runtime";
import {
  AiOpsDashboard,
  AuditorDashboard,
  FinanceDashboard,
  InfraDashboard,
  OwnerDashboard,
  ReleaseDashboard,
  SecurityDashboard,
  SuperDashboard,
  SupportDashboard,
} from "./Dashboards";

/** One dashboard per role, built from the role's purpose and its matrix rows. */
export function HomeScreen() {
  const s = usePreviewState();
  if (!s) return null;
  switch (s.personaRole) {
    case "platform_owner":
      return <OwnerDashboard s={s} />;
    case "super_admin":
      return <SuperDashboard s={s} />;
    case "infra_admin":
      return <InfraDashboard s={s} />;
    case "security_admin":
      return <SecurityDashboard s={s} />;
    case "finance_admin":
      return <FinanceDashboard s={s} />;
    case "ai_ops_admin":
      return <AiOpsDashboard s={s} />;
    case "release_manager":
      return <ReleaseDashboard s={s} />;
    case "support_agent":
      return <SupportDashboard s={s} />;
    case "platform_auditor":
      return <AuditorDashboard s={s} />;
  }
}
