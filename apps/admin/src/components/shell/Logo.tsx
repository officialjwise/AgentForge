/** The AgentForge mark (packages/ui brand/mark.svg geometry). Glyph follows the text color, node is the accent. */
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path d="M13.4 4h5.2l9.4 24h-5.4L16 10.6 9.4 28H4z" fill="currentColor" />
      <rect x="13.75" y="18.25" width="4.5" height="4.5" rx="1.1" fill="var(--af-color-accent)" />
    </svg>
  );
}
