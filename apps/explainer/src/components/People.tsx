import type { CSSProperties, ReactNode } from "react";
import { people, type Person, type PersonId } from "@/content/story";

/**
 * People in the film. They are original illustrations, never photographs: an out-of-focus
 * silhouette seen from behind for the room, and names, roles, cursors and comments inside the
 * interface. Every person is fictional (apps/website/src/content/story.ts).
 */

export type Hair = "short" | "long" | "bun" | "curly" | "headset";

const BUST =
  "M0 470 C6 372 52 324 120 308 C150 300 164 284 164 254 C136 234 121 196 121 152 C121 94 156 58 200 58 C244 58 279 94 279 152 C279 196 264 234 236 254 C236 284 250 300 280 308 C348 324 394 372 400 470 Z";

const HAIR: Record<Hair, ReactNode> = {
  short: null,
  long: (
    <path d="M112 150 C112 80 150 46 200 46 C250 46 288 80 288 150 C290 220 300 280 318 322 C286 318 262 300 252 268 L148 268 C138 300 114 318 82 322 C100 280 110 220 112 150 Z" />
  ),
  bun: (
    <>
      <circle cx="200" cy="40" r="34" />
      <path d="M116 150 C116 86 152 52 200 52 C248 52 284 86 284 150 L116 150 Z" />
    </>
  ),
  curly: (
    <>
      {[
        [132, 104, 40],
        [168, 70, 44],
        [214, 62, 46],
        [258, 86, 42],
        [282, 132, 36],
        [116, 150, 34],
        [200, 100, 60],
      ].map(([cx, cy, r], i) => (
        <circle key={i} cx={cx} cy={cy} r={r} />
      ))}
    </>
  ),
  headset: (
    <>
      <path
        d="M112 158 C112 84 150 44 200 44 C250 44 288 84 288 158"
        fill="none"
        stroke="currentColor"
        strokeWidth="13"
        strokeLinecap="round"
      />
      <rect x="96" y="140" width="30" height="62" rx="12" />
      <rect x="274" y="140" width="30" height="62" rx="12" />
    </>
  ),
};

interface SilhouetteProps {
  /** Width in px; the figure is 400 x 470 units. */
  w: number;
  hair?: Hair;
  /** Colour of the light that catches the figure's edge (the screen it faces). */
  rim?: string;
  rimOpacity?: number;
  style?: CSSProperties;
  flip?: boolean;
}

/**
 * Head and shoulders from behind. Place it large in the foreground of a Stage and blur its Plane
 * (depth of field) so it reads as a person out of focus, lit from the screen in front of them.
 */
export function Silhouette({
  w,
  hair = "short",
  rim = "rgb(143 128 255)",
  rimOpacity = 0.75,
  style,
  flip,
}: SilhouetteProps) {
  const id = `sil-${hair}-${rim.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <svg
      viewBox="0 -10 400 480"
      width={w}
      height={(w * 480) / 400}
      style={{ display: "block", transform: flip ? "scaleX(-1)" : undefined, ...style }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#171822" />
          <stop offset="0.55" stopColor="#0d0e14" />
          <stop offset="1" stopColor="#06070a" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={rim} stopOpacity="1" />
          <stop offset="0.5" stopColor={rim} stopOpacity="0.35" />
          <stop offset="1" stopColor={rim} stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-soft`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      {/* Edge light, behind the body so only a thin rim shows. */}
      <g
        filter={`url(#${id}-soft)`}
        opacity={rimOpacity}
        fill="none"
        stroke={`url(#${id}-rim)`}
        strokeWidth="9"
      >
        <path d={BUST} />
      </g>
      <g fill={`url(#${id}-fill)`} color="#07080c">
        <path d={BUST} />
        <g fill="#0b0c12">{HAIR[hair]}</g>
      </g>
    </svg>
  );
}

/* In-product presence ------------------------------------------------------------------------- */

export function who(id: PersonId): Person {
  return people[id];
}

interface AvatarProps {
  person: PersonId;
  size?: number;
  ring?: boolean;
  style?: CSSProperties;
}

/** Initials on a tinted disc, the film-scale twin of the website's avatars. */
export function Avatar({ person, size = 40, ring = false, style }: AvatarProps) {
  const p = people[person];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flex: "none",
        width: size,
        height: size,
        borderRadius: "50%",
        background: `color-mix(in srgb, ${p.tint} 26%, #14151b)`,
        border: `1.5px solid color-mix(in srgb, ${p.tint} 62%, transparent)`,
        boxShadow: ring ? `0 0 0 3px rgb(8 9 11), 0 0 0 4.5px ${p.tint}` : undefined,
        color: "var(--af-color-text)",
        fontSize: size * 0.38,
        fontWeight: 620,
        letterSpacing: "0.01em",
        ...style,
      }}
    >
      {p.initials}
    </span>
  );
}

/** Small agent marker: the accent core used wherever an agent, not a person, owns something. */
export function AgentDot({ size = 40, style }: { size?: number; style?: CSSProperties }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flex: "none",
        width: size,
        height: size,
        borderRadius: size * 0.3,
        background: "linear-gradient(160deg, #23213a, #15141f)",
        border: "1.5px solid var(--af-color-accent-line)",
        boxShadow: "0 0 18px -4px rgb(143 128 255 / 0.7)",
        ...style,
      }}
    >
      <span
        style={{
          width: size * 0.34,
          height: size * 0.34,
          borderRadius: size * 0.1,
          background: "var(--af-color-accent-strong)",
          boxShadow: "0 0 10px rgb(143 128 255 / 0.9)",
        }}
      />
    </span>
  );
}

interface CursorProps {
  x: number;
  y: number;
  person: PersonId;
  /** 0..1, shrinks the pointer briefly for a click. */
  press?: number;
  opacity?: number;
  size?: number;
  label?: boolean;
}

/** A collaborator's live cursor with their name, as in a shared workspace. */
export function Cursor({
  x,
  y,
  person,
  press = 0,
  opacity = 1,
  size = 30,
  label = true,
}: CursorProps) {
  const p = people[person];
  if (opacity <= 0.002) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        opacity,
        pointerEvents: "none",
        zIndex: 30,
        filter: "drop-shadow(0 6px 10px rgb(0 0 0 / 0.55))",
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        style={{
          display: "block",
          transform: `scale(${1 - press * 0.16})`,
          transformOrigin: "4px 2px",
        }}
      >
        <path
          d="M4 2 L4 19 L8.5 14.8 L11.6 21.5 L14.4 20.2 L11.3 13.6 L17.5 13.6 Z"
          fill={p.tint}
          stroke="#0b0c10"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
      </svg>
      {label ? (
        <span
          style={{
            position: "absolute",
            left: size * 0.7,
            top: size * 0.72,
            padding: `${size * 0.1}px ${size * 0.32}px`,
            borderRadius: size * 0.26,
            background: p.tint,
            color: "#0b0c10",
            fontSize: size * 0.46,
            fontWeight: 620,
            whiteSpace: "nowrap",
          }}
        >
          {p.first}
        </span>
      ) : null}
    </div>
  );
}

interface CommentProps {
  person: PersonId;
  children: ReactNode;
  width?: number;
  size?: number;
  style?: CSSProperties;
  /** Shows the person's role under their name. */
  role?: boolean;
}

/** A review comment or message from a person. */
export function Comment({
  person,
  children,
  width = 380,
  size = 19,
  style,
  role = true,
}: CommentProps) {
  const p = people[person];
  return (
    <div
      style={{
        width,
        display: "flex",
        gap: size * 0.7,
        padding: `${size * 0.75}px ${size * 0.9}px`,
        borderRadius: size * 0.9,
        background: "rgb(19 20 26 / 0.96)",
        border: "1px solid var(--af-color-border-strong)",
        boxShadow: "0 22px 50px -18px rgb(0 0 0 / 0.8)",
        ...style,
      }}
    >
      <Avatar person={person} size={size * 2} />
      <div style={{ minWidth: 0 }}>
        <p style={{ fontSize: size * 0.92, fontWeight: 620, lineHeight: 1.2 }}>
          {p.name}
          {role ? (
            <span
              style={{
                marginLeft: size * 0.5,
                fontWeight: 450,
                fontSize: size * 0.78,
                color: "var(--af-color-text-subtle)",
              }}
            >
              {p.role}
            </span>
          ) : null}
        </p>
        <p
          style={{
            marginTop: size * 0.25,
            fontSize: size,
            lineHeight: 1.35,
            color: "var(--af-color-text-muted)",
          }}
        >
          {children}
        </p>
      </div>
    </div>
  );
}

/** Overlapping avatars for "who is here". */
export function AvatarStack({ ids, size = 34 }: { ids: PersonId[]; size?: number }) {
  return (
    <span style={{ display: "inline-flex" }}>
      {ids.map((id, i) => (
        <Avatar
          key={id}
          person={id}
          size={size}
          style={{ marginLeft: i === 0 ? 0 : -size * 0.28, boxShadow: "0 0 0 2.5px #0d0e12" }}
        />
      ))}
    </span>
  );
}
