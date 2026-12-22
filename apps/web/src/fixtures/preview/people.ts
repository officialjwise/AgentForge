import type {
  ActivityItem,
  Integration,
  Invitation,
  Membership,
  Organization,
  Profile,
  Team,
  User,
  UserSession,
} from "@/preview/types";
import { D, H, ago, inDays } from "./time";

/** Synthetic people and organizations. Names are invented; every address uses example.test. */
export const organizations: Organization[] = [
  { id: "org-northwind", slug: "northwind", name: "Northwind Labs", planId: "teams", region: "Sample region A", createdAt: ago(400 * D), isNew: false },
  { id: "org-harbor", slug: "harbor", name: "Harbor & Pine Studio", planId: "pro", region: "Sample region B", createdAt: ago(210 * D), isNew: false },
  { id: "org-mine", slug: "my-org", name: "My organization", planId: "free", region: "Sample region A", createdAt: ago(2 * H), isNew: true },
  // The preview user is not a member of Orbit Freight until they accept its sample invitation.
  { id: "org-orbit", slug: "orbit", name: "Orbit Freight", planId: "teams", region: "Sample region C", createdAt: ago(300 * D), isNew: false },
];

export const users: User[] = [
  { id: "u-ada", name: "Ada Example", email: "ada@example.test", title: "Engineering lead", timezone: "UTC" },
  { id: "u-kwame", name: "Kwame Mensah", email: "kwame@example.test", title: "Staff engineer", timezone: "UTC" },
  { id: "u-priya", name: "Priya Raman", email: "priya@example.test", title: "Security engineer", timezone: "UTC+05:30" },
  { id: "u-tomas", name: "Tomás Herrera", email: "tomas@example.test", title: "Product designer", timezone: "UTC-05:00" },
  { id: "u-zoe", name: "Zoë Müller-Åkesson", email: "zoe.muller-akesson@example.test", title: "Finance and operations", timezone: "UTC+01:00" },
  { id: "u-chidi", name: "Chidi Okafor", email: "chidi@example.test", title: "Software engineer", timezone: "UTC+01:00" },
  { id: "u-mei", name: "Mei Lin", email: "mei@example.test", title: "Studio director", timezone: "UTC+08:00" },
  { id: "u-jonas", name: "Jonas Berg", email: "jonas@example.test", title: "Developer", timezone: "UTC+01:00" },
  { id: "u-ravi", name: "Ravi Shankar", email: "ravi@example.test", title: "Platform engineer", timezone: "UTC+05:30" },
  { id: "u-sofia", name: "Sofia Alves", email: "sofia@example.test", title: "Operations manager", timezone: "UTC" },
];

export const memberships: Membership[] = [
  { orgId: "org-northwind", userId: "u-ada", role: "owner", joinedAt: ago(400 * D), lastActiveAt: ago(5) },
  { orgId: "org-northwind", userId: "u-kwame", role: "admin", joinedAt: ago(380 * D), lastActiveAt: ago(3 * H) },
  { orgId: "org-northwind", userId: "u-priya", role: "security", joinedAt: ago(200 * D), lastActiveAt: ago(1 * D) },
  { orgId: "org-northwind", userId: "u-tomas", role: "member", joinedAt: ago(150 * D), lastActiveAt: ago(5 * D) },
  { orgId: "org-northwind", userId: "u-zoe", role: "billing", joinedAt: ago(90 * D), lastActiveAt: ago(12 * D) },
  { orgId: "org-northwind", userId: "u-chidi", role: "member", joinedAt: ago(20 * D), lastActiveAt: null },
  { orgId: "org-harbor", userId: "u-mei", role: "owner", joinedAt: ago(210 * D), lastActiveAt: ago(2 * H) },
  { orgId: "org-harbor", userId: "u-ada", role: "member", joinedAt: ago(60 * D), lastActiveAt: ago(3 * D) },
  { orgId: "org-harbor", userId: "u-jonas", role: "admin", joinedAt: ago(200 * D), lastActiveAt: ago(1 * D) },
  { orgId: "org-mine", userId: "u-ada", role: "owner", joinedAt: ago(2 * H), lastActiveAt: ago(2 * H) },
  { orgId: "org-orbit", userId: "u-ravi", role: "owner", joinedAt: ago(300 * D), lastActiveAt: ago(6 * H) },
  { orgId: "org-orbit", userId: "u-sofia", role: "admin", joinedAt: ago(280 * D), lastActiveAt: ago(2 * D) },
];

export const teams: Team[] = [
  { id: "team-platform", orgId: "org-northwind", name: "Platform", description: "Sync, pipelines and shared services.", memberIds: ["u-ada", "u-kwame", "u-chidi"] },
  { id: "team-product", orgId: "org-northwind", name: "Product experience", description: "Checkout, portal and design system.", memberIds: ["u-tomas", "u-kwame"] },
  { id: "team-security", orgId: "org-northwind", name: "Security review", description: "Findings triage and investigations.", memberIds: ["u-priya"] },
  { id: "team-studio", orgId: "org-harbor", name: "Studio web", description: "Website and booking flows.", memberIds: ["u-mei", "u-jonas", "u-ada"] },
  { id: "team-routing", orgId: "org-orbit", name: "Routing", description: "Route optimisation.", memberIds: ["u-ravi"] },
];

export const invitations: Invitation[] = [
  { id: "inv-1", orgId: "org-northwind", email: "lena.fischer@example.test", role: "member", invitedBy: "u-kwame", sentAt: ago(3 * D), expiresAt: inDays(4), status: "pending", resentCount: 0 },
  { id: "inv-2", orgId: "org-northwind", email: "samir@example.test", role: "admin", invitedBy: "u-ada", sentAt: ago(1 * D), expiresAt: inDays(6), status: "pending", resentCount: 1 },
  { id: "inv-3", orgId: "org-northwind", email: "old.contractor@example.test", role: "member", invitedBy: "u-kwame", sentAt: ago(30 * D), expiresAt: ago(23 * D), status: "expired", token: "expired-sample", resentCount: 0 },
  // Withdrawn by the organization; its link must look like any other link that can't be used.
  { id: "inv-5", orgId: "org-northwind", email: "former.vendor@example.test", role: "member", invitedBy: "u-kwame", sentAt: ago(9 * D), expiresAt: inDays(5), status: "revoked", token: "withdrawn-sample", resentCount: 0 },
  { id: "inv-4", orgId: "org-harbor", email: "nadia@example.test", role: "member", invitedBy: "u-mei", sentAt: ago(2 * D), expiresAt: inDays(5), status: "pending", resentCount: 0 },
  // Addressed to the preview user: accepting it adds Orbit Freight to their organizations.
  { id: "inv-orbit", orgId: "org-orbit", email: "ada@example.test", role: "member", invitedBy: "u-ravi", sentAt: ago(6 * H), expiresAt: inDays(7), status: "pending", token: "orbit-sample", resentCount: 0 },
];

export const integrations: Integration[] = [
  { id: "int-github", orgId: "org-northwind", provider: "github", name: "GitHub", state: "connected", detail: "GitHub App installed on 6 of 8 repositories.", scopes: ["contents:read", "pull_requests:write", "checks:read"], account: "northwind-labs (sample)", connectedAt: ago(390 * D), connectedBy: "u-ada" },
  { id: "int-slack", orgId: "org-northwind", provider: "slack", name: "Slack", state: "not_connected", detail: "Send approval requests and run summaries to a channel. Planned.", scopes: ["chat:write"], account: null, connectedAt: null, connectedBy: null },
  { id: "int-linear", orgId: "org-northwind", provider: "linear", name: "Linear", state: "error", detail: "Authorization expired. Reconnect to resume issue sync.", scopes: ["issues:read"], account: "northwind (sample)", connectedAt: ago(120 * D), connectedBy: "u-kwame" },
  { id: "int-notion", orgId: "org-northwind", provider: "notion", name: "Notion", state: "not_connected", detail: "Link design documents to projects. Planned.", scopes: ["pages:read"], account: null, connectedAt: null, connectedBy: null },
  { id: "int-github-h", orgId: "org-harbor", provider: "github", name: "GitHub", state: "connected", detail: "GitHub App installed on 2 repositories.", scopes: ["contents:read", "pull_requests:write"], account: "harbor-pine (sample)", connectedAt: ago(200 * D), connectedBy: "u-mei" },
  { id: "int-github-o", orgId: "org-orbit", provider: "github", name: "GitHub", state: "connected", detail: "GitHub App installed on 1 repository.", scopes: ["contents:read"], account: "orbit-freight (sample)", connectedAt: ago(290 * D), connectedBy: "u-ravi" },
];

export const profile: Profile = {
  userId: "u-ada",
  name: "Ada Example",
  displayName: "Ada",
  email: "ada@example.test",
  timezone: "UTC",
  title: "Engineering lead",
};

export const sessions: UserSession[] = [
  { id: "sess-current", device: "Mac", client: "Chrome (this browser)", approximateLocation: "Sample city A", address: "198.51.100.•••", signedInAt: ago(5 * H), lastSeenAt: ago(1), current: true, revoked: false },
  { id: "sess-cli", device: "Linux workstation", client: "Forge CLI (planned)", approximateLocation: "Sample city A", address: "198.51.100.•••", signedInAt: ago(3 * D), lastSeenAt: ago(9 * H), current: false, revoked: false },
  { id: "sess-win", device: "Windows laptop", client: "Edge", approximateLocation: "Sample city B", address: "203.0.113.•••", signedInAt: ago(9 * D), lastSeenAt: ago(2 * D), current: false, revoked: false },
];

export const activity: ActivityItem[] = [
  { id: "act-1", orgId: "org-northwind", at: ago(18), actor: "Software engineer agent", kind: "change", summary: "opened change CH-88 for review", href: "/changes/ch-88", projectId: "p-inv" },
  { id: "act-2", orgId: "org-northwind", at: ago(22), actor: "Software engineer agent", kind: "test", summary: "reran tests on feat/sync-retry: all passed", href: "/tests/tr-302", projectId: "p-inv" },
  { id: "act-3", orgId: "org-northwind", at: ago(31), actor: "Software engineer agent", kind: "test", summary: "test run failed: 1 failure in sync/retry", href: "/tests/tr-301", projectId: "p-inv" },
  { id: "act-4", orgId: "org-northwind", at: ago(52), actor: "Ada Example", kind: "task", summary: "started task T-142: add retry with backoff", href: "/tasks/t-142", projectId: "p-inv" },
  { id: "act-5", orgId: "org-northwind", at: ago(2 * H), actor: "Priya Raman", kind: "finding", summary: "opened investigation INV-4 from finding F-15", href: "/investigations/inv-4", projectId: "p-pipeline" },
  { id: "act-6", orgId: "org-northwind", at: ago(3 * H), actor: "Kwame Mensah", kind: "review", summary: "requested changes on CH-86", href: "/reviews/r-49", projectId: "p-billing" },
  { id: "act-7", orgId: "org-northwind", at: ago(5 * H), actor: "Deploy pipeline (sample)", kind: "deployment", summary: "deployed inventory-sync 1.8.0-rc.2 to staging", href: "/deployments/d-77", projectId: "p-inv" },
  { id: "act-8", orgId: "org-northwind", at: ago(9 * H), actor: "Software engineer agent", kind: "task", summary: "task T-137 failed: dependency upgrade broke 2 tests", href: "/tasks/t-137", projectId: "p-billing" },
  { id: "act-9", orgId: "org-northwind", at: ago(1 * D), actor: "Kwame Mensah", kind: "member", summary: "invited samir@example.test as admin", href: "/invitations", projectId: null },
  { id: "act-10", orgId: "org-northwind", at: ago(2 * D), actor: "Ada Example", kind: "settings", summary: "turned off model fallback for the organization", href: "/settings/models", projectId: null },
  { id: "act-11", orgId: "org-northwind", at: ago(3 * D), actor: "Tomás Herrera", kind: "project", summary: "updated Design system", href: "/projects/design-system", projectId: "p-design" },
  { id: "act-12", orgId: "org-northwind", at: ago(4 * D), actor: "Deploy pipeline (sample)", kind: "deployment", summary: "rolled back inventory-sync 1.7.2 in production", href: "/deployments/d-74", projectId: "p-inv" },
  { id: "act-h1", orgId: "org-harbor", at: ago(4 * H), actor: "Mei Lin", kind: "task", summary: "completed task T-201: booking confirmation email", href: "/tasks/t-201", projectId: "p-h-booking" },
  { id: "act-h2", orgId: "org-harbor", at: ago(1 * D), actor: "Jonas Berg", kind: "project", summary: "updated Studio website", href: "/projects/studio-site", projectId: "p-h-site" },
  { id: "act-o1", orgId: "org-orbit", at: ago(6 * H), actor: "Ravi Shankar", kind: "task", summary: "started task T-301: route optimiser benchmark", href: "/tasks/t-301", projectId: "p-o-routes" },
];
