// The limits and switches of the whole platform that the customer API works with. The administration
// changes them. The customer API reads what counts now from control.platform_settings; a key that is
// not there has the value that stands here.
interface Shared {
  readonly title: string;
  readonly description: string;
  readonly group: "staff" | "approvals" | "support" | "customers" | "features" | "maintenance";
}
export interface Amount extends Shared {
  readonly type: "integer";
  readonly unit: "minutes" | "hours" | "days";
  readonly minimum: number;
  readonly maximum: number;
  readonly default_value: number;
  readonly kind: "policy";
  // A smaller value is always the stricter one here.
}
export interface Switch extends Shared {
  readonly type: "boolean";
  readonly default_value: boolean;
  readonly kind: "flag" | "sensitive_flag" | "maintenance";
}
export type Setting = Amount | Switch;
export const published = {
  "customer.auth.session.absolute_lifetime": {
    title: "Longest customer session",
    description: "No organization can allow its members a longer one.",
    group: "customers",
    kind: "policy",
    type: "integer",
    unit: "hours",
    minimum: 1,
    maximum: 12,
    default_value: 12,
  },
  "customer.auth.session.idle_timeout": {
    title: "Idle customer sessions",
    description: "No organization can allow its members a longer one.",
    group: "customers",
    kind: "policy",
    type: "integer",
    unit: "minutes",
    minimum: 5,
    maximum: 30,
    default_value: 30,
  },
  "customer.auth.step_up.max_age": {
    title: "Second factor of customers",
    description:
      "How long a use of the second factor covers sensitive changes. No organization can allow more.",
    group: "customers",
    kind: "policy",
    type: "integer",
    unit: "minutes",
    minimum: 1,
    maximum: 15,
    default_value: 15,
  },
  "customer.invitation.expiry": {
    title: "Invitations of customers",
    description: "How long an invitation can be accepted. No organization can allow more.",
    group: "customers",
    kind: "policy",
    type: "integer",
    unit: "days",
    minimum: 1,
    maximum: 7,
    default_value: 7,
  },
  "feature.organization_creation": {
    title: "New organizations",
    description: "Whether customers can create organizations.",
    group: "features",
    kind: "flag",
    type: "boolean",
    default_value: true,
  },
  "feature.personal_workspaces": {
    title: "New personal workspaces",
    description: "Whether somebody can open a personal workspace. Existing ones stay as they are.",
    group: "features",
    kind: "flag",
    type: "boolean",
    default_value: true,
  },
  "feature.support_access": {
    title: "Support access",
    description:
      "Whether support can ask customers for access to their content. Switching it off ends nothing that was already granted.",
    group: "features",
    kind: "sensitive_flag",
    type: "boolean",
    default_value: true,
  },
  "maintenance.customer_changes": {
    title: "Maintenance",
    description:
      "While it is on, customers can read and cannot change anything, except for ending a session, a service identity or the access of support. Work that is under way goes on.",
    group: "maintenance",
    kind: "maintenance",
    type: "boolean",
    default_value: false,
  },
} as const satisfies Record<string, Setting>;
export type PublishedKey = keyof typeof published;
