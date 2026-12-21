/**
 * Typed synthetic fixtures for the isolated fixture previews (3D-1 and 3D-2).
 *
 * Everything here is invented: no real person, organization, address or credential. Names are chosen
 * to exercise layout (long values, non-ASCII). The live data path (`src/data`) imports this module in
 * exactly one place so that 3D-4 can replace the implementation without touching any screen. A
 * screen that renders from here is an isolated fixture preview and never counts as an integration
 * test (design section 3).
 */

/** Fixed "now" so every render, test and screenshot is deterministic. */
export const FIXTURE_NOW = "2026-12-21T10:00:00Z";

export type MemberRole = "owner" | "admin" | "member";
export type ProjectStatus = "active" | "archived" | "needs-attention";

export interface FixtureOrganization {
  id: string;
  name: string;
  slug: string;
  plan: string;
}
export interface FixtureUser {
  id: string;
  name: string;
  email: string;
}
export interface FixtureProject {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: ProjectStatus;
  visibility: "private" | "organization";
  updatedAt: string;
  owner: string;
}
export interface FixtureMember {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  joinedAt: string;
  lastActiveAt: string | null;
}
export interface FixtureInvitation {
  id: string;
  email: string;
  role: MemberRole;
  invitedBy: string;
  sentAt: string;
  expiresAt: string;
}
export interface FixtureActivity {
  id: string;
  actor: string;
  summary: string;
  target: string;
  at: string;
}

export const organization: FixtureOrganization = {
  id: "org_fixture_01",
  name: "Northwind Labs",
  slug: "northwind-labs",
  plan: "Fixture plan",
};

export const currentUser: FixtureUser = {
  id: "usr_fixture_ada",
  name: "Ada Example",
  email: "ada@example.test",
};

export const projects: readonly FixtureProject[] = [
  {
    id: "prj_01",
    name: "Inventory service",
    slug: "inventory-service",
    description: "Stock levels, reorder rules and supplier lookups.",
    status: "active",
    visibility: "organization",
    updatedAt: "2026-12-21T08:42:00Z",
    owner: "Ada Example",
  },
  {
    id: "prj_02",
    name: "Billing reconciliation pipeline",
    slug: "billing-reconciliation",
    description: "Nightly ledger match against provider statements.",
    status: "needs-attention",
    visibility: "private",
    updatedAt: "2026-12-20T17:15:00Z",
    owner: "Kwame Mensah",
  },
  {
    id: "prj_03",
    name: "Customer portal redesign",
    slug: "portal-redesign",
    description: "Responsive account area and invoice history.",
    status: "active",
    visibility: "organization",
    updatedAt: "2026-12-19T12:03:00Z",
    owner: "Priya Raman",
  },
  {
    id: "prj_04",
    name: "Mobile checkout (iOS and Android)",
    slug: "mobile-checkout",
    description: "Native checkout flow with saved payment methods.",
    status: "active",
    visibility: "private",
    updatedAt: "2026-12-18T09:30:00Z",
    owner: "Ada Example",
  },
  {
    id: "prj_05",
    name: "Warehouse telemetry ingest",
    slug: "warehouse-telemetry",
    description: "Scanner and conveyor events into the analytics store.",
    status: "active",
    visibility: "organization",
    updatedAt: "2026-12-17T15:48:00Z",
    owner: "Tomás Herrera",
  },
  {
    id: "prj_06",
    name: "Legacy order import tool",
    slug: "legacy-order-import",
    description: "One-off migration utility, kept for audit.",
    status: "archived",
    visibility: "private",
    updatedAt: "2026-11-30T10:00:00Z",
    owner: "Kwame Mensah",
  },
  {
    id: "prj_07",
    name: "A project with an exceptionally long name that must truncate cleanly in tables and lists without breaking the layout",
    slug: "long-name-project",
    description:
      "Exercises long-value handling in every view: names, slugs and descriptions wrap or truncate with the full value available.",
    status: "active",
    visibility: "organization",
    updatedAt: "2026-12-16T11:11:00Z",
    owner: "Zoë Müller-Åkesson",
  },
  {
    id: "prj_08",
    name: "Search relevance experiments",
    slug: "search-relevance",
    description: "Offline evaluation harness for ranking changes.",
    status: "active",
    visibility: "organization",
    updatedAt: "2026-12-15T14:20:00Z",
    owner: "Priya Raman",
  },
  {
    id: "prj_09",
    name: "Supplier onboarding forms",
    slug: "supplier-onboarding",
    description: "Guided data collection with validation.",
    status: "active",
    visibility: "private",
    updatedAt: "2026-12-12T09:05:00Z",
    owner: "Ada Example",
  },
  {
    id: "prj_10",
    name: "Notification preferences API",
    slug: "notification-prefs",
    description: "Per-user channels and quiet hours.",
    status: "needs-attention",
    visibility: "organization",
    updatedAt: "2026-12-10T16:40:00Z",
    owner: "Tomás Herrera",
  },
  {
    id: "prj_11",
    name: "Internal docs site",
    slug: "internal-docs",
    description: "Engineering handbook and runbooks.",
    status: "active",
    visibility: "organization",
    updatedAt: "2026-12-08T13:00:00Z",
    owner: "Zoë Müller-Åkesson",
  },
  {
    id: "prj_12",
    name: "Data retention jobs",
    slug: "data-retention",
    description: "Scheduled deletion according to the retention policy.",
    status: "archived",
    visibility: "private",
    updatedAt: "2026-11-02T08:00:00Z",
    owner: "Kwame Mensah",
  },
];

export const members: readonly FixtureMember[] = [
  { id: "usr_fixture_ada", name: "Ada Example", email: "ada@example.test", role: "owner", joinedAt: "2026-03-02T09:00:00Z", lastActiveAt: "2026-12-21T09:55:00Z" },
  { id: "usr_02", name: "Kwame Mensah", email: "kwame@example.test", role: "admin", joinedAt: "2026-03-14T11:20:00Z", lastActiveAt: "2026-12-20T17:15:00Z" },
  { id: "usr_03", name: "Priya Raman", email: "priya@example.test", role: "admin", joinedAt: "2026-04-01T08:10:00Z", lastActiveAt: "2026-12-19T12:03:00Z" },
  { id: "usr_04", name: "Tomás Herrera", email: "tomas@example.test", role: "member", joinedAt: "2026-05-22T14:45:00Z", lastActiveAt: "2026-12-17T15:48:00Z" },
  { id: "usr_05", name: "Zoë Müller-Åkesson", email: "zoe.muller-akesson@example.test", role: "member", joinedAt: "2026-06-09T10:30:00Z", lastActiveAt: "2026-12-16T11:11:00Z" },
  { id: "usr_06", name: "Chidi Okafor", email: "chidi@example.test", role: "member", joinedAt: "2026-08-17T09:15:00Z", lastActiveAt: null },
];

export const invitations: readonly FixtureInvitation[] = [
  { id: "inv_01", email: "lena.fischer@example.test", role: "member", invitedBy: "Kwame Mensah", sentAt: "2026-12-18T10:00:00Z", expiresAt: "2026-12-25T10:00:00Z" },
  { id: "inv_02", email: "samir@example.test", role: "admin", invitedBy: "Ada Example", sentAt: "2026-12-20T13:30:00Z", expiresAt: "2026-12-27T13:30:00Z" },
];

export const activity: readonly FixtureActivity[] = [
  { id: "act_01", actor: "Ada Example", summary: "updated the description of", target: "Inventory service", at: "2026-12-21T08:42:00Z" },
  { id: "act_02", actor: "Kwame Mensah", summary: "invited lena.fischer@example.test to", target: "Northwind Labs", at: "2026-12-18T10:00:00Z" },
  { id: "act_03", actor: "Priya Raman", summary: "created the project", target: "Customer portal redesign", at: "2026-12-19T12:03:00Z" },
  { id: "act_04", actor: "Ada Example", summary: "changed the role of Chidi Okafor to member in", target: "Northwind Labs", at: "2026-12-17T09:20:00Z" },
  { id: "act_05", actor: "Tomás Herrera", summary: "archived the project", target: "Legacy order import tool", at: "2026-11-30T10:00:00Z" },
];
