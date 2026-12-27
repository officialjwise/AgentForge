/**
 * The workspace's pages that no service provides yet. The live app answers each of these addresses
 * with a page that says so and what will provide it: no sample rows, no controls that do nothing.
 * The preview's sidebar has a page at each address (`src/preview/routes.ts`), so a bookmark from it
 * lands here, not on "This page doesn't exist". Addresses below these (a task, an evidence item)
 * stay not found, because no such record can exist yet.
 *
 * The words are for customers: no milestone or phase names.
 */

/** What provides a planned page, and so what its "when" sentence says. */
export type PlannedSource =
  "agents" | "repositories" | "security" | "vault" | "deployment" | "observability" | "connectors";

export interface PlannedSection {
  /** The address under the organization: `/{org}/{slug}`. */
  slug: string;
  title: string;
  /** What the page will show, one sentence. */
  shows: string;
  source: PlannedSource;
  /** A page of the live app that already shows part of it, if there is one. */
  partly?: string;
}

/** One sentence per source: what has to be connected before the page can open. */
export const PLANNED_SOURCE_TEXT: Readonly<Record<PlannedSource, string>> = {
  agents: "It opens here when the agents are connected to this workspace.",
  repositories: "It opens here when repositories can be connected to this workspace.",
  security: "It opens here when security scanning is connected to this workspace.",
  vault:
    "It opens here when this workspace is connected to the evidence vault. Until then nothing from the vault is shown, not even an empty list.",
  deployment: "It opens here when deployments can be made from this workspace.",
  observability: "It opens here when your running applications can report to this workspace.",
  connectors: "It opens here when connectors can be added to this workspace.",
};

export const PLANNED_SECTIONS: readonly PlannedSection[] = [
  {
    slug: "tasks",
    title: "Tasks",
    shows:
      "Describing a task, approving its plan before anything is edited, and every task's history.",
    source: "agents",
  },
  {
    slug: "conversations",
    title: "Conversations",
    shows: "Your conversations with the agents about each task.",
    source: "agents",
  },
  {
    slug: "agents",
    title: "Agents",
    shows: "The agents that can work in this organization, and what each one may do.",
    source: "agents",
  },
  {
    slug: "artifacts",
    title: "Artifacts",
    shows: "The designs, test results and other files that tasks produce.",
    source: "agents",
  },
  {
    slug: "plugins",
    title: "Plugins",
    shows: "The connectors and tools added to this workspace, and what each one may do.",
    source: "connectors",
  },
  {
    slug: "repositories",
    title: "Repositories",
    shows:
      "The repositories this organization connects. Only the repositories you choose are read.",
    source: "repositories",
  },
  {
    slug: "changes",
    title: "Code changes",
    shows: "The changes the agents propose, for you to review before anything is merged.",
    source: "repositories",
  },
  {
    slug: "reviews",
    title: "Reviews",
    shows: "Reviews of proposed changes, and the approvals each one still needs.",
    source: "repositories",
  },
  {
    slug: "tests",
    title: "Tests",
    shows: "Test runs and their results, as the test tools reported them.",
    source: "agents",
  },
  {
    slug: "environments",
    title: "Environments",
    shows: "Every environment of this organization's projects, with its deployments and health.",
    source: "deployment",
    partly: "Each project's environments, and their names, are on that project's page now.",
  },
  {
    slug: "findings",
    title: "Findings",
    shows: "Security findings, each with its source, severity and the evidence for it.",
    source: "security",
  },
  {
    slug: "investigations",
    title: "Investigations",
    shows: "Investigation cases, who may work on each one, and their reports.",
    source: "vault",
  },
  {
    slug: "evidence",
    title: "Evidence",
    shows: "Preserved evidence, its integrity checks and its chain of custody.",
    source: "vault",
  },
  {
    slug: "timeline",
    title: "Timeline",
    shows: "A timeline reconstructed from preserved evidence, with what is known and what is not.",
    source: "vault",
  },
  {
    slug: "deployments",
    title: "Deployments",
    shows: "Deployments, their approvals and their rollbacks.",
    source: "deployment",
  },
  {
    slug: "logs",
    title: "Logs",
    shows: "Diagnostic logs from your running applications.",
    source: "observability",
  },
  {
    slug: "monitoring",
    title: "Monitoring",
    shows: "The health and measurements of your running applications.",
    source: "observability",
  },
];

const BY_SLUG = new Map(PLANNED_SECTIONS.map((s) => [s.slug, s]));

/** The planned page at an address under the organization, or null when there is none. */
export function plannedSection(slug: string): PlannedSection | null {
  return BY_SLUG.get(slug) ?? null;
}
