// The protective controls: what one person can stop at once, and how it is undone (FR-ADM-028). Every
// part of the platform that can stop something adds its control here, and the process does not start
// when one has no class A action behind it or when somebody could undo it as quickly as it was done.
import type { Operation } from "../../api/operation";
import { rules, type Action } from "../authz/engine";
export interface Control {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly action: Action;
  // The operation that carries it out.
  readonly operation: string;
  // How the former state comes back. Nothing where time or the person themselves does that.
  readonly reversal: { readonly action: Action; readonly operation: string } | null;
}
export function registered(controls: readonly Control[], operations: readonly Operation[]) {
  const offers = (id: string, action: Action) =>
    operations.some((o) => o.id === id && [o.duty].flat().includes(action));
  const keys = new Set<string>();
  for (const { key, action, operation, reversal } of controls) {
    if (
      keys.has(key) ||
      rules[action].class !== "A" ||
      !offers(operation, action) ||
      (reversal &&
        (rules[reversal.action].class === "A" || !offers(reversal.operation, reversal.action)))
    )
      throw Error("Protective control: " + key);
    keys.add(key);
  }
  return controls;
}
export const controls: readonly Control[] = [
  {
    key: "suspend_organization",
    title: "Suspend an organization",
    description:
      "Its members can still sign in and see that it is suspended. Everything else of it is closed, for people and for programs.",
    action: "organization.suspend",
    operation: "suspendOrganization",
    reversal: { action: "organization.reinstate", operation: "reinstateOrganization" },
  },
  {
    key: "disable_user",
    title: "Disable a customer's account",
    description: "The person is signed out everywhere and cannot sign in again.",
    action: "user.disable",
    operation: "disableUser",
    reversal: { action: "user.reinstate", operation: "reinstateUser" },
  },
  {
    key: "end_user_sessions",
    title: "End a customer's sessions",
    description: "The person is signed out everywhere. They can sign in again at once.",
    action: "user.sessions.revoke",
    operation: "revokeUserSessions",
    reversal: null,
  },
  {
    key: "suspend_staff",
    title: "Suspend a member of staff",
    description:
      "They are signed out and can no longer sign in. They keep their roles, and none of them counts.",
    action: "staff.suspend",
    operation: "suspendStaff",
    reversal: { action: "staff.reinstate", operation: "reinstateStaff" },
  },
  {
    key: "end_staff_sessions",
    title: "End the sessions of a member of staff",
    description: "They are signed out everywhere. They can sign in again at once.",
    action: "staff.sessions.revoke",
    operation: "revokeStaffSessions",
    reversal: null,
  },
  {
    key: "take_staff_role",
    title: "Take away a role",
    description: "It ends at once, and so do the sessions of the person.",
    action: "staff.grant.revoke",
    operation: "revokeStaffRole",
    reversal: { action: "staff.appoint", operation: "grantStaffRole" },
  },
  {
    key: "end_support_access",
    title: "End support access",
    description: "Every ticket of it stops working. A new access takes a new decision.",
    action: "support.access.end",
    operation: "endSupportAccess",
    reversal: null,
  },
  {
    key: "stop_recovery",
    title: "Stop a recovery",
    description:
      "An owner ends a recovery that somebody began outside of the platform. Another one needs another signature.",
    action: "recovery.cancel",
    operation: "cancelRecovery",
    reversal: null,
  },
  {
    key: "pause_changes",
    title: "Pause changes by customers",
    description:
      "Customers can read and sign in, but not change anything. What was running goes on.",
    action: "maintenance.start",
    operation: "changePlatformSetting",
    reversal: { action: "maintenance.end", operation: "changePlatformSetting" },
  },
  {
    key: "tighten_policy",
    title: "Tighten a rule",
    description: "A shorter session, a shorter wait or a lower limit, for everybody.",
    action: "policy.tighten",
    operation: "changePlatformSetting",
    reversal: { action: "policy.broaden", operation: "changePlatformSetting" },
  },
];
