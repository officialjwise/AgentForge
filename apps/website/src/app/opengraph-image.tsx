import { ImageResponse } from "next/og";
import { colors } from "@agentforge/ui/tokens";

export const alt = "AgentForge: From idea to production, engineered with AI.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const c = colors.dark;

/** Social preview generated at build time from the shared tokens. No external fonts or assets. */
export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: `radial-gradient(ellipse 70% 60% at 50% -10%, rgba(143,128,255,0.28), transparent), ${c.bg}`,
        color: c.text,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <svg width="56" height="56" viewBox="0 0 32 32">
          <path fill={c.text} d="M13.4 4h5.2l9.4 24h-5.4L16 10.6 9.4 28H4z" />
          <rect x="13.75" y="18.25" width="4.5" height="4.5" rx="1.1" fill={c.accent} />
        </svg>
        <span style={{ fontSize: 40, fontWeight: 600, letterSpacing: -1 }}>AgentForge</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <span style={{ fontSize: 76, fontWeight: 600, letterSpacing: -3, lineHeight: 1.02 }}>
          From idea to production, engineered with AI.
        </span>
        <span style={{ fontSize: 28, color: c.textMuted }}>
          A governed AI software engineering platform. Developed by J-Wise Tech Solutions.
        </span>
      </div>
    </div>,
    size,
  );
}
