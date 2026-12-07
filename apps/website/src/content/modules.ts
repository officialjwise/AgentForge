/**
 * The planned platform modules, grouped by what they are responsible for. One plain sentence
 * each, written for someone deciding whether the platform fits their team: what the module does,
 * not how it is built. Every module is planned; none has shipped.
 */
export interface PlatformModule {
  name: string;
  /** What it is responsible for, in one sentence. */
  line: string;
  /** A page that says more, when one exists. */
  href?: string;
}

export interface ModuleGroup {
  id: string;
  title: string;
  summary: string;
  modules: PlatformModule[];
}

export const moduleGroups: ModuleGroup[] = [
  {
    id: "surfaces",
    title: "Where you work",
    summary: "Four ways into the same projects, permissions and records.",
    modules: [
      {
        name: "Forge IDE",
        line: "A desktop editor with agents, plans, diffs, approvals and evidence in the same window.",
        href: "/product/ide",
      },
      {
        name: "Forge Web",
        line: "The organization workspace for projects, runs, reviews, releases, investigations, roles and budgets.",
        href: "/product/cloud",
      },
      {
        name: "Forge CLI",
        line: "Scriptable runs, reviews, releases and evidence checks with structured output.",
        href: "/product/cli",
      },
      {
        name: "Forge Extension",
        line: "AgentForge inside VS Code: chat, task plans, diff review, approvals and findings.",
        href: "/product/ide",
      },
    ],
  },
  {
    id: "agents",
    title: "Agents and context",
    summary: "What lets an agent plan, remember and work from the right code.",
    modules: [
      {
        name: "ForgeCore",
        line: "Coordinates agents and models: plans the work, routes each step and enforces budgets.",
        href: "/product/agents",
      },
      {
        name: "ForgeHarness",
        line: "Runs an agent step by step: it proposes an action, the action is checked, executed and its real result recorded.",
      },
      {
        name: "ForgeMemory",
        line: "Keeps project context, task plans, notes and checkpoints, so a run can pause and resume.",
      },
      {
        name: "ForgeIndex",
        line: "Searches and maps your code, so agents work from the right files at the right revision.",
      },
    ],
  },
  {
    id: "execution",
    title: "Doing the work",
    summary: "Real execution in an isolated workspace, with real results.",
    modules: [
      {
        name: "ForgeRuntime",
        line: "Isolated workspaces on your machine, in a container, on a server you enroll or in a managed sandbox.",
        href: "/docs/backends",
      },
      {
        name: "ForgeTerminal",
        line: "Runs real commands with time limits, bounded output and exit codes.",
      },
      {
        name: "ForgeBrowser",
        line: "Opens and tests web applications in an isolated browser: clicks, screenshots and end-to-end checks.",
      },
      {
        name: "ForgeTest",
        line: "Finds and runs your test suites, and keeps passed, failed, skipped and unavailable results apart.",
      },
      {
        name: "ForgeArtifacts",
        line: "Versioned requirements, designs, wireframes, previews and test reports, each with its approvals.",
      },
    ],
  },
  {
    id: "delivery",
    title: "Connecting and delivering",
    summary: "Governed access to tools, and a governed path to production.",
    modules: [
      {
        name: "ForgeMCP",
        line: "Connects agents to tools and services. Every call is checked for identity, scope and policy before it runs.",
        href: "/product/integrations",
      },
      {
        name: "ForgeDeploy",
        line: "Builds once, verifies the artifact and promotes it through environments, with approvals, health checks and rollback.",
        href: "/product/deploy",
      },
    ],
  },
  {
    id: "assurance",
    title: "Security, evidence and operations",
    summary: "Who may do what, what actually happened, and how the system is doing.",
    modules: [
      {
        name: "ForgeIdentity",
        line: "People, organizations, roles, service identities and single sign-on across every surface.",
      },
      {
        name: "ForgeShield",
        line: "Policy enforcement, security scanning, runtime alerts and authorized incident actions.",
        href: "/product/devsecops",
      },
      {
        name: "ForgeSensor",
        line: "Independently records runtime activity for authorized workloads, and reports what it could not see.",
        href: "/product/forensics",
      },
      {
        name: "ForgeForensics",
        line: "Preserves evidence, verifies its integrity, keeps the chain of custody and rebuilds timelines.",
        href: "/product/forensics",
      },
      {
        name: "ForgeObserve",
        line: "Metrics, traces, health and usage for the platform and your releases, kept separate from forensic evidence.",
      },
    ],
  },
];

export const platformModules: PlatformModule[] = moduleGroups.flatMap((g) => g.modules);
