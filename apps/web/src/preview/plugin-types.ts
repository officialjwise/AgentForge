/**
 * Types of the plugins and connectors PREVIEW (owner design brief of 2026-12-23). They describe what
 * the screens need, not a contract: the connector, grant, reminder and reviewed-action contracts
 * belong to Phase 5 (5A and 5D) and nobody edits them before then. The screen-to-operation inventory
 * (apps/web/docs/3d-plugins-inventory.md) lists the operations these shapes stand for.
 */

export type IsoTime = string;

export type PluginKind = "connector" | "skill";

/** The groups of the Phase 5 catalogue (prompts/05d-connectors-and-plugins.md). */
export type PluginCategory =
  | "development"
  | "planning"
  | "mail"
  | "calendar"
  | "messaging"
  | "documents"
  | "data"
  | "infrastructure"
  | "design"
  | "observability"
  | "payments";

export const CATEGORY_LABELS: Record<PluginCategory, string> = {
  development: "Source control and development",
  planning: "Project work",
  mail: "Mail",
  calendar: "Calendar and reminders",
  messaging: "Team messages",
  documents: "Documents",
  data: "Data",
  infrastructure: "Infrastructure and hosting",
  design: "Design and diagrams",
  observability: "Observability",
  payments: "Payments (test mode)",
};

export interface PluginTool {
  name: string;
  access: "read" | "write";
  description: string;
}

export interface PluginScope {
  id: string;
  label: string;
  access: "read" | "write";
}

export interface PluginExample {
  prompt: string;
  /** A short illustration of the result, drawn as a neutral card (never a vendor screenshot). */
  result: { title: string; lines: string[] };
}

export interface PluginListing {
  /** Stable id, also the URL segment. */
  id: string;
  /** The service it works with, for the provider filter. */
  provider: string;
  name: string;
  kind: PluginKind;
  /** Who publishes it, as the listing states it. */
  /** Null while it is not decided whether a first-party adapter or the provider's own server is used. */
  publisher: string | null;
  /** Short monogram drawn in place of a brand mark: no vendor mark is licensed for the preview. */
  monogram: string;
  /** Hue of the monogram tile, from the design tokens' neutral ramp (0 means neutral). */
  hue: number;
  category: PluginCategory;
  summary: string;
  description: string[];
  tools: PluginTool[];
  /** Interaction features of the connector, such as interactive previews. */
  features: string[];
  examples: PluginExample[];
  tryIt: string[];
  scopes: PluginScope[];
  /** Where data goes when the plugin runs, in plain words. */
  destinations: string[];
  /** A safe public endpoint, shown only when the listing has one. Synthetic in the preview. */
  endpoint: string | null;
  signIn: "required" | "none" | "github_app";
  /** A verified badge appears only with a known verification source. */
  verification: { source: string } | null;
  /** Curated by the AgentForge team. The preview has no usage data, so nothing is ranked by use. */
  featured: boolean;
  listedAt: IsoTime;
  /** Destinations only when the listing gives them; none are invented. */
  links: { docs: string | null; support: string | null; privacy: string | null };
  /** Whether the preview can show a connection flow for it, or it waits for a later phase. */
  availability: "available" | "planned";
  plannedNote?: string;
  /** A plugin that would run code on a machine. AgentForge runs none in this preview. */
  runsCode?: { where: string };
  /** Files of a skill bundle (names only). */
  files?: string[];
  related: string[];
  /** Whether several accounts of this provider can be connected. */
  multiAccount: boolean;
}

export type ConnectionStatus = "connected" | "expired" | "error" | "pending" | "revoked";

export interface PluginConnection {
  id: string;
  pluginId: string;
  /** A personal connection belongs to one person; an installation belongs to the organization. */
  owner: "personal" | "organization";
  account: string;
  status: ConnectionStatus;
  scopes: string[];
  resources: string[];
  connectedBy: string;
  connectedAt: IsoTime;
  lastSyncAt: IsoTime | null;
  failure: string | null;
  /** Reminders this connection would deliver, which stop when it is revoked. */
  pendingReminders: number;
  /** Turned off without disconnecting: kept, but no agent may use it. */
  paused?: boolean;
}

/** A plugin added to the workspace without a connection: a skill, or a connector not yet connected. */
export interface AddedPlugin {
  pluginId: string;
  addedAt: IsoTime;
  /** Added, but waiting for something the preview cannot provide (the Forge CLI, for example). */
  inactiveReason: string | null;
}

export interface PluginApproval {
  pluginId: string;
  actions: "read" | "read_write";
  teams: "all" | string[];
  projects: "all" | string[];
}

export interface PluginPolicy {
  /** Providers members may connect. A provider that is not listed needs an access request. */
  approved: PluginApproval[];
  allowUpload: boolean;
  allowCustomConnectors: boolean;
  allowMarketplaces: boolean;
}

export type RequestStatus = "pending" | "granted" | "denied" | "revoked";

export interface AccessRequest {
  id: string;
  pluginId: string;
  requestedBy: string;
  reason: string;
  at: IsoTime;
  status: RequestStatus;
  decidedBy: string | null;
  decidedAt: IsoTime | null;
}

export interface PluginActivity {
  id: string;
  at: IsoTime;
  actor: string;
  pluginId: string;
  summary: string;
  /** A redacted receipt: enough to match a provider record, never its content. */
  receipt: string;
}

/* Reviewed actions ---------------------------------------------------------------------- */

export type DeliveryStatus =
  "draft" | "approved" | "sending" | "accepted" | "failed" | "uncertain" | "saved" | "cancelled";

export interface Attachment {
  name: string;
  size: string;
}

export interface MailAction {
  id: string;
  kind: "mail";
  pluginId: string;
  taskId: string;
  account: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  attachments: Attachment[];
  status: DeliveryStatus;
  /** The revision the approval was given for. An edit makes a new revision and clears it. */
  revision: number;
  approvedRevision: number | null;
  failure: string | null;
}

export interface EventAction {
  id: string;
  kind: "event";
  pluginId: string;
  taskId: string;
  calendar: string;
  title: string;
  start: string;
  end: string;
  timeZone: string;
  attendees: string[];
  recurrence: string;
  notifyAttendees: boolean;
  change: "create" | "update";
  changes: string[];
  status: DeliveryStatus;
  revision: number;
  approvedRevision: number | null;
  failure: string | null;
}

export interface TaskItem {
  id: string;
  title: string;
  assignee: string | null;
  due: string | null;
  change: "create" | "update";
  status: DeliveryStatus;
  failure: string | null;
}

export interface TasksAction {
  id: string;
  kind: "tasks";
  pluginId: string;
  taskId: string;
  destination: string;
  items: TaskItem[];
  status: DeliveryStatus;
  revision: number;
  approvedRevision: number | null;
  failure: string | null;
}

export interface ReminderAction {
  id: string;
  kind: "reminder";
  pluginId: string;
  taskId: string;
  destination: string;
  text: string;
  at: string;
  timeZone: string;
  recurrence: string;
  notify: string;
  status: DeliveryStatus;
  revision: number;
  approvedRevision: number | null;
  failure: string | null;
}

export type ProposedAction = MailAction | EventAction | TasksAction | ReminderAction;

/** The simulated provider answer for the next send (a preview control, never a real result). */
export type SimulatedOutcome = "accepted" | "failed" | "uncertain";

/* Repositories ------------------------------------------------------------------------ */

export interface AuthorizedRepository {
  fullName: string;
  defaultBranch: string;
  branches: string[];
  visibility: "private" | "public";
}

/** A GitHub account or organization the workspace's GitHub connection may act for. */
export interface RepositoryOwner {
  login: string;
  kind: "user" | "organization";
  /** Whether the workspace policy lets AgentForge create repositories here. */
  canCreate: boolean;
  /** Whether the GitHub App is installed for this owner. */
  installed: boolean;
  repositories: AuthorizedRepository[];
}

export type RepositoryChoice = "create" | "connect" | "none";

/** The New project brief kept while the person connects a provider in the same workspace. */
export interface ProjectBrief {
  name: string;
  slug: string;
  description: string;
  visibility: "private" | "organization";
  repoChoice: RepositoryChoice | null;
  repo: {
    owner: string;
    name: string;
    description: string;
    visibility: "private" | "public";
    publicConfirmed: boolean;
    existing: string;
    branch: string;
  };
}

/** A connection setup that left for the provider and has not come back. */
export interface PendingGrant {
  pluginId: string;
  account: string;
  owner: "personal" | "organization";
  returnTo: string;
  startedAt: number;
}

export interface PluginSeed {
  connections: PluginConnection[];
  added: AddedPlugin[];
  policy: PluginPolicy;
  requests: AccessRequest[];
  activity: PluginActivity[];
  actions: ProposedAction[];
  owners: RepositoryOwner[];
}
