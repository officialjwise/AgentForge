import type { Administration } from "@agentforge/sdk-administration";
import type { RoleId } from "@/domain/roles";

export type StaffMe = Administration.components["schemas"]["StaffMe"];
export type StaffRole = StaffMe["roles"][number]["role"];

/**
 * The API's role identifiers and the console's own (`console_id` in
 * packages/contracts/authz/platform-matrix.v1.json; tests/unit/live-api.test.ts compares them).
 */
export const CONSOLE_ROLE: Record<StaffRole, RoleId> = {
  platform_owner: "platform_owner",
  super_administrator: "super_admin",
  infrastructure_administrator: "infra_admin",
  security_administrator: "security_admin",
  finance_administrator: "finance_admin",
  ai_operations_administrator: "ai_ops_admin",
  release_manager: "release_manager",
  customer_support_agent: "support_agent",
  platform_auditor: "platform_auditor",
};

/** The roles somebody holds now. One this console does not know is left out: it opens nothing. */
export function heldRoles(me: StaffMe): RoleId[] {
  return me.roles.flatMap(({ role }) =>
    Object.hasOwn(CONSOLE_ROLE, role) ? [CONSOLE_ROLE[role]] : [],
  );
}

/** Whether the API lists something as readable for this person. It decides every request again. */
export const mayRead = (me: StaffMe, action: StaffMe["abilities"][number]["action"]) =>
  me.abilities.some((a) => a.action === action && a.can.includes("read"));
