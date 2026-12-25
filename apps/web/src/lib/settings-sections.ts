/**
 * The Settings dialog's information architecture, shared by the preview and the live app: its groups
 * and sections, and the location format that makes a section addressable (`?settings=`). Who may open
 * a section is not decided here: the preview derives it from a sample role (`src/preview`), the live
 * app from the API's `permissions`.
 *
 * Location format: `<section>[.<anchor>][/<item>...]`, for example `billing.invoices`,
 * `people/member/u-kwame` or `billing/plan-change`. An empty location is the section list (used as
 * the first screen on narrow viewports).
 */

export type SettingsGroup = "Personal" | "Workspace" | "Plan" | "Engineering";

export type SettingsSectionId =
  | "account"
  | "login"
  | "appearance"
  | "notifications"
  | "general"
  | "people"
  | "integrations"
  | "usage"
  | "billing"
  | "models"
  | "api";

export interface SettingsAnchorDef {
  id: string;
  label: string;
  keywords: readonly string[];
}

export interface SettingsSectionBase {
  id: SettingsSectionId;
  group: SettingsGroup;
  label: string;
  /** One line under the section title. */
  summary: string;
  /** Personal sections affect only you; organization sections affect everyone in the active organization. */
  scope: "personal" | "organization";
  anchors: readonly SettingsAnchorDef[];
  keywords: readonly string[];
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  "Personal",
  "Workspace",
  "Plan",
  "Engineering",
];

export const SETTINGS_SECTION_BASES: readonly SettingsSectionBase[] = [
  {
    id: "account",
    group: "Personal",
    label: "Account",
    summary: "Your profile, sign-in identity and organizations.",
    scope: "personal",
    anchors: [
      {
        id: "profile",
        label: "Profile",
        keywords: ["name", "display name", "title", "time zone", "timezone"],
      },
      {
        id: "identity",
        label: "Identity",
        keywords: ["email", "identity provider", "password", "passkey"],
      },
      {
        id: "organizations",
        label: "Organizations",
        keywords: [
          "workspaces",
          "leave organization",
          "create organization",
          "switch organization",
        ],
      },
    ],
    keywords: ["profile", "me", "user"],
  },
  {
    id: "login",
    group: "Personal",
    label: "Security & login",
    summary: "Multi-factor authentication and where you are signed in.",
    scope: "personal",
    anchors: [
      {
        id: "mfa",
        label: "Multi-factor authentication",
        keywords: ["mfa", "2fa", "two-factor", "security key", "authenticator"],
      },
      {
        id: "sessions",
        label: "Sessions",
        keywords: ["devices", "signed in", "sign out everywhere", "revoke"],
      },
    ],
    keywords: ["security", "login", "sign-in"],
  },
  {
    id: "appearance",
    group: "Personal",
    label: "Appearance",
    summary: "Theme, density, sidebar and tables on this device.",
    scope: "personal",
    anchors: [],
    keywords: ["preferences", "display", "interface"],
  },
  {
    id: "notifications",
    group: "Personal",
    label: "Notifications",
    summary: "What reaches you, and the organization's notification rules.",
    scope: "personal",
    anchors: [
      { id: "yours", label: "Your notifications", keywords: ["email", "alerts", "me"] },
      {
        id: "categories",
        label: "By category",
        keywords: ["in app", "email", "updates", "always sent", "security messages"],
      },
      {
        id: "rules",
        label: "Organization rules",
        keywords: ["digest", "approvals", "findings alerts"],
      },
    ],
    keywords: ["email", "alerts", "notify"],
  },
  {
    id: "general",
    group: "Workspace",
    label: "General",
    summary: "Workspace type, organization defaults and security policy.",
    scope: "organization",
    anchors: [
      {
        id: "workspace-type",
        label: "Workspace type",
        keywords: ["personal workspace", "turn into an organization", "convert", "managed"],
      },
      {
        id: "defaults",
        label: "Organization defaults",
        keywords: ["visibility", "invitation expiry", "rows"],
      },
      {
        id: "security",
        label: "Security policy",
        keywords: ["second factor", "mfa", "idle sign-out", "session length", "step-up"],
      },
      {
        id: "always-on",
        label: "Always on",
        keywords: ["safety", "invariants", "tenant isolation", "audit"],
      },
    ],
    keywords: ["organization", "workspace", "policy"],
  },
  {
    id: "people",
    group: "Workspace",
    label: "People",
    summary: "Members, teams and invitations.",
    scope: "organization",
    anchors: [
      { id: "members", label: "Members", keywords: ["users", "roles", "people"] },
      { id: "teams", label: "Teams", keywords: ["groups"] },
      { id: "invitations", label: "Invitations", keywords: ["invite", "invites", "add people"] },
    ],
    keywords: ["members", "users", "roles"],
  },
  {
    id: "integrations",
    group: "Workspace",
    label: "Integrations",
    summary: "Connected services and the access each one has.",
    scope: "organization",
    anchors: [],
    keywords: ["github", "slack", "linear", "notion", "connections", "apps"],
  },
  {
    id: "usage",
    group: "Plan",
    label: "Usage",
    summary: "Limits, measured usage and where it comes from.",
    scope: "organization",
    anchors: [
      {
        id: "limits",
        label: "Plan limits",
        keywords: ["quota", "entitlements", "overage", "meter"],
      },
      {
        id: "breakdown",
        label: "Breakdown",
        keywords: ["tokens", "compute", "by project", "by model"],
      },
    ],
    keywords: ["tokens", "compute", "consumption", "quota"],
  },
  {
    id: "billing",
    group: "Plan",
    label: "Billing",
    summary: "Plan and renewal, payment methods and invoices.",
    scope: "organization",
    anchors: [
      {
        id: "subscription",
        label: "Plan and renewal",
        keywords: ["subscription", "plan", "renewal", "upgrade", "downgrade", "change plan"],
      },
      {
        id: "payment-methods",
        label: "Payment methods",
        keywords: ["card", "payment", "credit card"],
      },
      {
        id: "invoices",
        label: "Invoices",
        keywords: ["invoice", "receipts", "billing history", "statements"],
      },
    ],
    keywords: ["payment", "subscription", "plan"],
  },
  {
    id: "models",
    group: "Engineering",
    label: "Models",
    summary: "Your coding defaults and the organization's model policy.",
    scope: "personal",
    anchors: [
      { id: "yours", label: "Your defaults", keywords: ["model", "effort", "coding preferences"] },
      {
        id: "policy",
        label: "Workspace policy",
        keywords: ["fallback", "concurrent runs", "default profile"],
      },
    ],
    keywords: ["model", "ai", "anthropic", "google", "effort"],
  },
  {
    id: "api",
    group: "Engineering",
    label: "API Access",
    summary: "Organization API keys and their limits.",
    scope: "organization",
    anchors: [
      { id: "keys", label: "API keys", keywords: ["tokens", "service identity", "key"] },
      { id: "key-policy", label: "Key policy", keywords: ["expiry", "lifetime"] },
    ],
    keywords: ["api", "keys", "programmatic"],
  },
];

export function sectionBaseById(id: string): SettingsSectionBase | undefined {
  return SETTINGS_SECTION_BASES.find((s) => s.id === id);
}

export interface SettingsLocation {
  section: SettingsSectionId | null;
  anchor: string | null;
  item: readonly string[];
}

/**
 * An item segment may hold an underscore, because the API's ids do (`usr_…`, `team_…`). Dots,
 * slashes, `%` and anything else outside these letters are refused, so a malformed value opens the
 * section list instead of another place.
 */
const LOCATION = /^[a-z][a-z-]*(\.[a-z][a-z0-9-]*)?(\/[a-z0-9][a-z0-9_-]{0,80}){0,3}$/;

/** Parses `?settings=`. Unknown or malformed values open the section list instead of guessing. */
export function parseLocation(value: string | null): SettingsLocation | null {
  if (value === null) return null;
  if (value === "" || !LOCATION.test(value)) return { section: null, anchor: null, item: [] };
  const [head = "", ...item] = value.split("/");
  const [section = "", anchor = null] = head.split(".");
  const def = sectionBaseById(section);
  if (!def) return { section: null, anchor: null, item: [] };
  const knownAnchor = anchor && def.anchors.some((a) => a.id === anchor) ? anchor : null;
  return { section: def.id, anchor: knownAnchor, item };
}

export function formatLocation(loc: SettingsLocation): string {
  if (!loc.section) return "";
  return `${loc.section}${loc.anchor ? `.${loc.anchor}` : ""}${loc.item.length ? `/${loc.item.join("/")}` : ""}`;
}

/** The URL of the current page with the Settings dialog at `location` (null closes it). Other parameters are kept. */
export function withSettings(pathname: string, search: string, location: string | null): string {
  const q = new URLSearchParams(search);
  if (location === null) q.delete("settings");
  else q.set("settings", location);
  const qs = q
    .toString()
    .replace(/settings=([^&]*)/, (_, v: string) => `settings=${decodeURIComponent(v)}`);
  return `${pathname}${qs ? `?${qs}` : ""}`;
}

export interface SettingsSearchEntry {
  id: string;
  label: string;
  /** Where the entry sits, for the result's second line. */
  trail: string;
  location: string;
  /** The element to scroll to and highlight after opening. */
  target: string | null;
  kind: "section" | "group" | "setting";
  key: string | null;
  sectionId: SettingsSectionId;
  /** A second section the person must also be able to see, or null. */
  alsoRequires: SettingsSectionId | null;
  haystack: string;
}

/** The search entries for every section and its titled groups, in the dialog's order. */
export function sectionSearchEntries(): SettingsSearchEntry[] {
  const out: SettingsSearchEntry[] = [];
  for (const s of SETTINGS_SECTION_BASES) {
    out.push({
      id: `s-${s.id}`,
      label: s.label,
      trail: s.group,
      location: s.id,
      target: null,
      kind: "section",
      key: null,
      sectionId: s.id,
      alsoRequires: null,
      haystack: [s.label, s.group, s.summary, ...s.keywords].join(" ").toLowerCase(),
    });
    for (const a of s.anchors) {
      out.push({
        id: `a-${s.id}-${a.id}`,
        label: a.label,
        trail: `${s.group} › ${s.label}`,
        location: `${s.id}.${a.id}`,
        target: `section-${a.id}`,
        kind: "group",
        key: null,
        sectionId: s.id,
        alsoRequires: null,
        haystack: [a.label, s.label, ...a.keywords].join(" ").toLowerCase(),
      });
    }
  }
  return out;
}

const SECTION_ORDER = new Map(SETTINGS_SECTION_BASES.map((s, i) => [s.id, i]));
const KIND_ORDER = { group: 0, section: 1, setting: 2 } as const;

/** Every query word must appear; label matches rank first, then the section order. */
export function searchSettings(
  index: readonly SettingsSearchEntry[],
  query: string,
  visible: (id: SettingsSectionId) => boolean,
): SettingsSearchEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const q = words.join(" ");
  const score = (e: SettingsSearchEntry) => {
    const label = e.label.toLowerCase();
    if (label === q) return 0;
    if (label.startsWith(q)) return 1;
    if (label.includes(q)) return 2;
    return 3;
  };
  return index
    .filter(
      (e) =>
        visible(e.sectionId) &&
        (e.alsoRequires === null || visible(e.alsoRequires)) &&
        words.every((w) => e.haystack.includes(w) || e.label.toLowerCase().includes(w)),
    )
    .sort(
      (a, b) =>
        score(a) - score(b) ||
        SECTION_ORDER.get(a.sectionId)! - SECTION_ORDER.get(b.sectionId)! ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
    );
}

/** A link to this same screen with `?settings=` opens that location in the dialog. */
export function sameScreenSettingsLocation(url: URL, currentPath: string): string | null {
  if (url.pathname === currentPath && url.searchParams.has("settings"))
    return url.searchParams.get("settings") ?? "";
  return null;
}
