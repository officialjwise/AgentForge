import type { PluginListing } from "@/preview/plugin-types";

/**
 * The mark of a plugin: a neutral monogram tile, grey for connectors (no brand colour) and tinted
 * for skills, which are AgentForge's own. No provider logo is shown here: a logo beside a
 * "Connected" or "Connect" state would suggest a working connector, and none exists yet (owner
 * decision DEC-1D-232, recorded in coordination records not yet published). Decorative: the name is
 * always written beside it.
 */
export function PluginMark({
  listing,
  size = 28,
}: {
  listing: Pick<PluginListing, "id" | "monogram" | "hue" | "kind">;
  size?: number;
}) {
  return (
    <span
      className="plugin-mark"
      data-kind={listing.kind}
      aria-hidden="true"
      style={
        {
          width: size,
          height: size,
          fontSize: Math.round(size * 0.36),
          "--mark-hue": listing.kind === "connector" ? 0 : listing.hue,
          "--mark-chroma": listing.kind === "connector" || listing.hue === 0 ? 0 : 0.09,
        } as React.CSSProperties
      }
    >
      {listing.monogram}
    </span>
  );
}

/** The verified mark, shown only when the listing names its verification source. */
export function VerifiedMark({ source }: { source: string }) {
  return (
    <span className="plugin-verified" title={source}>
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M8 1.5l1.6 1.2 2-.1.6 1.9 1.6 1.2-.6 1.9.6 1.9-1.6 1.2-.6 1.9-2-.1L8 14.5l-1.6-1.2-2 .1-.6-1.9L2.2 10.3l.6-1.9-.6-1.9 1.6-1.2.6-1.9 2 .1z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M5.6 8.1l1.6 1.6 3.2-3.3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="af-sr-only">Verified: {source}</span>
    </span>
  );
}

export const KIND_LABELS = { connector: "Connector", skill: "Skill" } as const;

/** "By AgentForge", or a plain statement that the publisher is not decided yet. */
export function byPublisher(listing: { publisher: string | null }): string {
  return listing.publisher ? `By ${listing.publisher}` : "Publisher not decided yet";
}
