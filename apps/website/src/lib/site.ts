/**
 * Site-level configuration. The production origin is NOT decided yet, so nothing here invents
 * a domain: canonical URLs are emitted only when NEXT_PUBLIC_SITE_URL is configured.
 */
const configuredOrigin = process.env.NEXT_PUBLIC_SITE_URL?.trim() || undefined;

/**
 * The single indexing condition for the whole site: an explicit opt-in AND an approved origin.
 * next.config.ts repeats the same two checks for the X-Robots-Tag header because it cannot import
 * from src/. Change both together.
 */
const indexable = process.env.NEXT_PUBLIC_SITE_INDEXABLE === "true" && Boolean(configuredOrigin);

export const site = {
  name: "AgentForge",
  owner: "J-Wise Tech Solutions",
  tagline: "From idea to production, engineered with AI.",
  description:
    "AgentForge is a governed AI software engineering platform developed by J-Wise Tech Solutions. Teams and AI agents plan, build, test, review, deploy and monitor software inside approval gates you control, and every action is designed to leave verifiable evidence. In development.",
  /** Absolute origin used for metadata. Falls back to the local preview origin. */
  origin: configuredOrigin ?? "http://localhost:3000",
  /** True only when an approved public origin is configured. */
  hasCanonicalOrigin: Boolean(configuredOrigin),
  /** True only when NEXT_PUBLIC_SITE_INDEXABLE=true and NEXT_PUBLIC_SITE_URL are both set. */
  indexable,
  /**
   * Official social accounts. None are configured, so the footer renders none. Add an entry only
   * for an owner-approved account that actually exists.
   */
  social: [] as ReadonlyArray<{ label: string; href: string }>,
  /** Date of the content in this build; update when copy changes materially. */
  contentDate: "2026-12-07",
} as const;
