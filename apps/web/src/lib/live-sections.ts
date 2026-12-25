import type { Membership } from "@/api/account";
import type { SettingsSectionId } from "./settings-sections";

/**
 * Which Settings sections the live app opens, and why not when it doesn't. The person's own sections
 * always open. An organization's section opens only inside that organization, and only when the
 * membership's `permissions` (from the API) include the action that reads it; a role name is never
 * used for that. A section that the live app does not have yet is planned, whatever the permissions.
 */

export const PERSONAL_SECTIONS: ReadonlySet<SettingsSectionId> = new Set([
  "account",
  "login",
  "appearance",
  "notifications",
]);

/** The organization sections the live app has, with the permission that reads each one. */
export const LIVE_ORG_SECTIONS: Readonly<Partial<Record<SettingsSectionId, string>>> = {
  general: "setting.read",
  people: "member.read",
  usage: "entitlement.read",
  api: "service_identity.read",
};

export type SectionAccess = "open" | "planned" | "no-access" | "needs-organization";

export function liveSectionAccess(
  id: SettingsSectionId,
  membership: Pick<Membership, "permissions"> | null,
): SectionAccess {
  if (PERSONAL_SECTIONS.has(id)) return "open";
  if (!membership) return "needs-organization";
  const permission = LIVE_ORG_SECTIONS[id];
  if (!permission) return "planned";
  return membership.permissions.includes(permission) ? "open" : "no-access";
}

/** Whether the membership's permissions include an action, as the API listed them. */
export function allows(membership: Pick<Membership, "permissions">, action: string): boolean {
  return membership.permissions.includes(action);
}
