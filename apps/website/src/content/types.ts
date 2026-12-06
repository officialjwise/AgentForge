/**
 * Availability model used everywhere on the site. Nothing may be shown as "available" unless
 * it genuinely exists and has been verified. As of Phase 0A only this website is available.
 */
export type Availability = "planned" | "in-development" | "available";

export const availabilityLabel: Record<Availability, string> = {
  planned: "Planned",
  "in-development": "In development",
  available: "Available",
};

/** Every mock UI on the site carries one of these labels, prominently. */
export type PreviewKind = "concept-preview" | "illustrative-demo";

export const previewLabel: Record<PreviewKind, string> = {
  "concept-preview": "Concept preview",
  "illustrative-demo": "Illustrative demo",
};

export const previewDisclaimer: Record<PreviewKind, string> = {
  "concept-preview":
    "A design concept of a planned product surface. It is not a screenshot of shipping software.",
  "illustrative-demo":
    "Runs only in your browser with synthetic data. No AgentForge backend, model or real execution is involved.",
};

export interface NavLink {
  label: string;
  href: string;
  description?: string;
}

export interface NavGroup {
  label: string;
  links: NavLink[];
}
