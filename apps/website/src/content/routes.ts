import type { NavGroup, NavLink } from "./types";

/**
 * Registry of every public route. Used by the sitemap, navigation tests and the Playwright
 * crawl, so a page that exists but is missing here (or the reverse) fails CI.
 */
export interface RouteEntry {
  path: string;
  title: string;
  /** Content area. The sitemap derives its priority hint from it; content is static in 0A. */
  section: "home" | "product" | "company" | "developers" | "resources" | "legal" | "account";
  /** Excluded from the sitemap (internal reference pages). */
  internal?: boolean;
}

export const docsSlugs = [
  "getting-started",
  "lifecycle",
  "governance",
  "evidence",
  "backends",
  "surfaces",
  "api",
  "coverage-limits",
] as const;
export type DocsSlug = (typeof docsSlugs)[number];

export const blogSlugs = ["evidence-not-logs", "building-in-phases"] as const;
export type BlogSlug = (typeof blogSlugs)[number];

export const legalSlugs = ["privacy", "terms", "notices"] as const;
export type LegalSlug = (typeof legalSlugs)[number];

export const routes: RouteEntry[] = [
  { path: "/", title: "Home", section: "home" },
  { path: "/product", title: "Platform", section: "product" },
  { path: "/product/projects", title: "Projects and collaboration", section: "product" },
  { path: "/product/agents", title: "Agents", section: "product" },
  { path: "/product/ide", title: "Forge IDE", section: "product" },
  { path: "/product/cli", title: "Forge CLI", section: "product" },
  { path: "/product/integrations", title: "Tools and integrations", section: "product" },
  { path: "/product/deploy", title: "Delivery and releases", section: "product" },
  { path: "/product/cloud", title: "Forge Web and cloud", section: "product" },
  { path: "/product/devsecops", title: "DevSecOps", section: "product" },
  { path: "/product/forensics", title: "Forensic readiness", section: "product" },
  { path: "/enterprise", title: "Enterprise", section: "company" },
  { path: "/pricing", title: "Pricing", section: "company" },
  { path: "/download", title: "Download", section: "developers" },
  { path: "/docs", title: "Documentation", section: "developers" },
  ...docsSlugs.map((slug) => ({
    path: `/docs/${slug}`,
    title: `Docs: ${slug}`,
    section: "developers" as const,
  })),
  { path: "/changelog", title: "Changelog", section: "developers" },
  { path: "/blog", title: "Blog", section: "resources" },
  ...blogSlugs.map((slug) => ({
    path: `/blog/${slug}`,
    title: `Blog: ${slug}`,
    section: "resources" as const,
  })),
  { path: "/company", title: "Company", section: "company" },
  { path: "/contact", title: "Contact", section: "company" },
  { path: "/support", title: "Support", section: "resources" },
  { path: "/trust", title: "Trust", section: "company" },
  { path: "/status", title: "Status", section: "resources" },
  ...legalSlugs.map((slug) => ({
    path: `/legal/${slug}`,
    title: `Legal: ${slug}`,
    section: "legal" as const,
  })),
  { path: "/signin", title: "Sign in", section: "account" },
  { path: "/early-access", title: "Early access", section: "account" },
  { path: "/brand", title: "Brand", section: "company", internal: true },
];

export const productLinks: NavLink[] = [
  {
    label: "Platform overview",
    href: "/product",
    description: "The governed lifecycle, from requirements to runtime",
  },
  {
    label: "Projects and collaboration",
    href: "/product/projects",
    description: "Plans, tasks and teamwork beside the code",
  },
  {
    label: "Agents",
    href: "/product/agents",
    description: "Specialized roles with real boundaries",
  },
  {
    label: "Forge IDE",
    href: "/product/ide",
    description: "A familiar editor with agents built in",
  },
  {
    label: "Forge CLI",
    href: "/product/cli",
    description: "Scriptable runs with structured output",
  },
  {
    label: "Tools and integrations",
    href: "/product/integrations",
    description: "ForgeMCP: governed access to tools",
  },
  {
    label: "Delivery and releases",
    href: "/product/deploy",
    description: "ForgeDeploy: verified, approved releases",
  },
  {
    label: "Forge Web and cloud",
    href: "/product/cloud",
    description: "Workspaces, backends and automations",
  },
  {
    label: "DevSecOps",
    href: "/product/devsecops",
    description: "Policy, scanning and supply-chain controls",
  },
  {
    label: "Forensic readiness",
    href: "/product/forensics",
    description: "Evidence and provenance by design",
  },
];

export const developerLinks: NavLink[] = [
  { label: "Documentation", href: "/docs", description: "Concepts and getting started" },
  { label: "Download", href: "/download", description: "Planned platforms and channels" },
  { label: "Changelog", href: "/changelog", description: "What has actually shipped" },
  { label: "Status", href: "/status", description: "Service health reporting" },
];

export const primaryNav: Array<NavLink | (NavGroup & { href?: undefined })> = [
  { label: "Product", links: productLinks },
  { label: "Agents", href: "/product/agents" },
  { label: "Developers", links: developerLinks },
  { label: "Enterprise", href: "/enterprise" },
  { label: "Pricing", href: "/pricing" },
];

/**
 * Footer groups. Every link points at a page that exists; a capability page explains its own
 * status. Do not add links to pages, accounts or services that do not exist.
 */
export const footerNav: NavGroup[] = [
  {
    label: "Product",
    links: [
      { label: "Platform overview", href: "/product" },
      { label: "Projects and collaboration", href: "/product/projects" },
      { label: "Lifecycle", href: "/docs/lifecycle" },
      { label: "Early access", href: "/early-access" },
    ],
  },
  {
    label: "Forge IDE",
    links: [
      { label: "Forge IDE", href: "/product/ide" },
      { label: "Forge CLI", href: "/product/cli" },
      { label: "Download plans", href: "/download" },
    ],
  },
  {
    label: "AI Agents",
    links: [
      { label: "Specialized agents", href: "/product/agents" },
      { label: "Tools and integrations", href: "/product/integrations" },
      { label: "Governance", href: "/docs/governance" },
    ],
  },
  {
    label: "Cloud Platform",
    links: [
      { label: "Forge Web and cloud", href: "/product/cloud" },
      { label: "Delivery and releases", href: "/product/deploy" },
      { label: "Execution backends", href: "/docs/backends" },
      { label: "Surfaces", href: "/docs/surfaces" },
    ],
  },
  {
    label: "Security and Forensics",
    links: [
      { label: "DevSecOps", href: "/product/devsecops" },
      { label: "Forensic readiness", href: "/product/forensics" },
      { label: "Evidence model", href: "/docs/evidence" },
      { label: "Coverage limits", href: "/docs/coverage-limits" },
    ],
  },
  {
    label: "Developers",
    links: [
      { label: "Getting started", href: "/docs/getting-started" },
      { label: "Download", href: "/download" },
    ],
  },
  {
    label: "Documentation",
    links: [
      { label: "All documentation", href: "/docs" },
      { label: "Concepts", href: "/docs/lifecycle" },
    ],
  },
  {
    label: "API and SDK",
    links: [{ label: "API and SDK plans", href: "/docs/api" }],
  },
  {
    label: "Resources",
    links: [
      { label: "Evidence, not logs", href: "/blog/evidence-not-logs" },
      { label: "Building in phases", href: "/blog/building-in-phases" },
      { label: "Brand", href: "/brand" },
    ],
  },
  {
    label: "Blog and Changelog",
    links: [
      { label: "Blog", href: "/blog" },
      { label: "Changelog", href: "/changelog" },
    ],
  },
  {
    label: "Enterprise",
    links: [
      { label: "Enterprise overview", href: "/enterprise" },
      { label: "Trust center", href: "/trust" },
    ],
  },
  {
    label: "Pricing",
    links: [
      { label: "Planned plans", href: "/pricing" },
      { label: "Compare plans", href: "/pricing#compare" },
    ],
  },
  {
    label: "Support",
    links: [
      { label: "Support", href: "/support" },
      { label: "Contact", href: "/contact" },
    ],
  },
  {
    label: "Company",
    links: [
      { label: "About", href: "/company" },
      { label: "Contact", href: "/contact" },
    ],
  },
  {
    label: "Privacy and Legal",
    links: [
      { label: "Privacy (draft)", href: "/legal/privacy" },
      { label: "Terms (draft)", href: "/legal/terms" },
      { label: "Third-party notices", href: "/legal/notices" },
    ],
  },
  {
    label: "System Status",
    links: [{ label: "Status page", href: "/status" }],
  },
];
