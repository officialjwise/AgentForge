/**
 * The synthetic settings registry (design section 2). Each entry carries what the design requires of
 * a registry row that the UI needs: key, description, type, units, allowed values or bounds, safe
 * default, owner, permitted scopes, who may write at each scope, change effect and the layers that
 * currently set it. The real registry comes from the 3A contract (3D-3). Keys are namespaced and
 * unique; `validateRegistry` in `@/lib/settings` checks that and the unit tests run it.
 */
export type Scope = "platform" | "organization" | "user";
export type SettingEffect = "immediately" | "next-session" | "next-run";
export type WriterRole = "owner" | "admin" | "member";

export interface SettingDef {
  key: string;
  group: "interface" | "tables" | "organization" | "security";
  label: string;
  description: string;
  type: "enum" | "boolean" | "integer";
  unit?: string;
  /** Allowed values for enum, boolean and integer-choice settings. */
  allowed?: readonly (string | number | boolean)[];
  /** Inclusive bounds for free integer settings. */
  bounds?: { min: number; max: number };
  default: string | number | boolean;
  owner: string;
  permittedScopes: readonly Scope[];
  /** Roles that may write at each permitted scope. A scope with no entry is read-only for everyone. */
  writers: Partial<Record<Scope, readonly WriterRole[]>>;
  effect: SettingEffect;
  /** Values currently set per layer. `locked` stops every lower-priority layer from overriding. */
  layers: {
    platform?: { value: string | number | boolean; locked?: boolean };
    organization?: { value: string | number | boolean; locked?: boolean };
  };
  /** A restrictive upper bound set by a higher-priority scope. */
  restriction?: { scope: "platform" | "organization"; max: number; reason: string };
}

export const settingRegistry: readonly SettingDef[] = [
  {
    key: "ui.theme",
    group: "interface",
    label: "Theme",
    description: "Colour scheme of the workspace. System follows the operating system.",
    type: "enum",
    allowed: ["dark", "light", "system"],
    default: "dark",
    owner: "web",
    permittedScopes: ["user"],
    writers: { user: ["owner", "admin", "member"] },
    effect: "immediately",
    layers: {},
  },
  {
    key: "ui.density",
    group: "interface",
    label: "Density",
    description: "Row height and spacing of tables, forms and panels.",
    type: "enum",
    allowed: ["comfortable", "compact"],
    default: "comfortable",
    owner: "web",
    permittedScopes: ["user"],
    writers: { user: ["owner", "admin", "member"] },
    effect: "immediately",
    layers: {},
  },
  {
    key: "ui.sidebar.collapsed",
    group: "interface",
    label: "Collapse the sidebar",
    description: "Show the navigation as an icon rail on wide screens.",
    type: "boolean",
    default: false,
    owner: "web",
    permittedScopes: ["user"],
    writers: { user: ["owner", "admin", "member"] },
    effect: "immediately",
    layers: {},
  },
  {
    key: "tables.defaultPageSize",
    group: "tables",
    label: "Rows per page",
    description: "How many rows a table shows before it paginates.",
    type: "integer",
    unit: "rows",
    allowed: [10, 25, 50],
    default: 10,
    owner: "web",
    permittedScopes: ["organization", "user"],
    writers: { organization: ["owner", "admin"], user: ["owner", "admin", "member"] },
    effect: "immediately",
    layers: { organization: { value: 25 } },
    restriction: {
      scope: "organization",
      max: 25,
      reason: "Your organization limits tables to 25 rows per page.",
    },
  },
  {
    key: "org.invitations.expiryDays",
    group: "organization",
    label: "Invitation expiry",
    description: "How long a member invitation stays valid before it must be sent again.",
    type: "integer",
    unit: "days",
    bounds: { min: 1, max: 30 },
    default: 7,
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: ["owner", "admin"] },
    effect: "next-session",
    layers: { organization: { value: 7 } },
    restriction: {
      scope: "platform",
      max: 14,
      reason: "The platform allows invitations to stay valid for at most 14 days.",
    },
  },
  {
    key: "security.session.maxIdleMinutes",
    group: "security",
    label: "Idle sign-out",
    description: "Minutes of inactivity before a session ends. Set by the platform for every organization.",
    type: "integer",
    unit: "minutes",
    bounds: { min: 5, max: 480 },
    default: 60,
    owner: "identity",
    permittedScopes: ["platform"],
    writers: {},
    effect: "next-session",
    layers: { platform: { value: 60, locked: true } },
  },
];
