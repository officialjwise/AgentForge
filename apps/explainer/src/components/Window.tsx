import type { CSSProperties, ReactNode } from "react";

interface WindowProps {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  style?: CSSProperties;
  bodyStyle?: CSSProperties;
  className?: string;
  /** Title bar height in px. */
  bar?: number;
}

/** Product window frame in the website's `.window` style (graphite, hairline, deep shadow). */
export function Window({
  title,
  right,
  children,
  style,
  bodyStyle,
  className,
  bar = 46,
}: WindowProps) {
  return (
    <div
      className={`window ${className ?? ""}`}
      style={{ display: "flex", flexDirection: "column", ...style }}
    >
      <div
        style={{
          height: bar,
          flex: "none",
          display: "flex",
          alignItems: "center",
          gap: 14,
          padding: "0 18px",
          borderBottom: "1px solid var(--af-color-border)",
          background: "var(--af-color-surface-1)",
        }}
      >
        <span style={{ display: "flex", gap: 8 }}>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              style={{
                width: 12,
                height: 12,
                borderRadius: 99,
                background: "var(--af-color-surface-3)",
              }}
            />
          ))}
        </span>
        <span
          style={{
            flex: 1,
            textAlign: "center",
            fontFamily: "var(--font-mono)",
            fontSize: 16,
            color: "var(--af-color-text-subtle)",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {title}
        </span>
        <span style={{ minWidth: 52, display: "flex", justifyContent: "flex-end" }}>{right}</span>
      </div>
      <div style={{ flex: 1, minHeight: 0, position: "relative", ...bodyStyle }}>{children}</div>
    </div>
  );
}
