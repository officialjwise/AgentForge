import type { Availability } from "./types";

/**
 * Working plan hypotheses from the product constitution. Prices, currencies, quotas, trials,
 * taxes and the payment provider are NOT approved, so no number is shown anywhere on the site.
 */
export interface PlanTier {
  id: "free" | "pro" | "teams" | "enterprise";
  name: string;
  audience: string;
  priceNote: string;
  highlights: string[];
  status: Availability;
  emphasis?: boolean;
}

export const plans: PlanTier[] = [
  {
    id: "free",
    name: "Free",
    audience: "Individuals exploring local-first workflows",
    priceNote: "Pricing not yet set",
    highlights: [
      "Forge CLI and VS Code extension",
      "Local execution on your own machine",
      "Bring your own model key, where approved",
      "Community documentation",
    ],
    status: "planned",
  },
  {
    id: "pro",
    name: "Pro",
    audience: "Professional engineers who want managed runs",
    priceNote: "Pricing not yet set",
    highlights: [
      "Everything in Free",
      "Forge IDE desktop editor",
      "Managed cloud sandboxes with usage limits",
      "Evidence export and offline verification",
    ],
    status: "planned",
    emphasis: true,
  },
  {
    id: "teams",
    name: "Teams",
    audience: "Engineering teams that share projects and approvals",
    priceNote: "Pricing not yet set",
    highlights: [
      "Everything in Pro",
      "Organization workspaces, seats and roles",
      "Shared approval inbox and policies",
      "Automations and GitHub App integration",
    ],
    status: "planned",
  },
  {
    id: "enterprise",
    name: "Enterprise",
    audience: "Organizations with security, audit and deployment requirements",
    priceNote: "Contact model to be defined",
    highlights: [
      "SSO, MFA and fine-grained access control",
      "Self-hosted or dedicated deployment options",
      "Protected evidence vault and custody controls",
      "Audit exports, retention and legal hold",
    ],
    status: "planned",
  },
];

export interface ComparisonRow {
  feature: string;
  values: Record<PlanTier["id"], boolean | string>;
}

export const comparison: Array<{ group: string; rows: ComparisonRow[] }> = [
  {
    group: "Surfaces",
    rows: [
      { feature: "Forge CLI", values: { free: true, pro: true, teams: true, enterprise: true } },
      {
        feature: "VS Code extension",
        values: { free: true, pro: true, teams: true, enterprise: true },
      },
      {
        feature: "Forge IDE desktop",
        values: { free: false, pro: true, teams: true, enterprise: true },
      },
      {
        feature: "Forge Web workspace",
        values: { free: "Personal", pro: "Personal", teams: true, enterprise: true },
      },
    ],
  },
  {
    group: "Execution",
    rows: [
      {
        feature: "Local execution",
        values: { free: true, pro: true, teams: true, enterprise: true },
      },
      {
        feature: "Managed cloud sandboxes",
        values: { free: false, pro: "Usage limited", teams: "Pooled", enterprise: "Custom" },
      },
      {
        feature: "Self-hosted backends",
        values: { free: false, pro: false, teams: true, enterprise: true },
      },
    ],
  },
  {
    group: "Governance and evidence",
    rows: [
      {
        feature: "Policy gates and approvals",
        values: { free: "Personal", pro: "Personal", teams: true, enterprise: true },
      },
      {
        feature: "Evidence export and verification",
        values: { free: "Local", pro: true, teams: true, enterprise: true },
      },
      {
        feature: "Protected evidence vault",
        values: { free: false, pro: false, teams: false, enterprise: true },
      },
      {
        feature: "SSO and audit exports",
        values: { free: false, pro: false, teams: false, enterprise: true },
      },
    ],
  },
];
