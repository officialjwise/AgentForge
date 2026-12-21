"use client";

import {
  Accessibility,
  Bell,
  Globe,
  Keyboard,
  Palette,
  Search,
  ShieldCheck,
  User,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar, Badge, Button, SegmentedControl, Switch } from "@agentforge/ui/react";
import { ROLES } from "@/domain/roles";
import { NOTIFY_CATEGORIES, resetPrefs, setPref, usePrefs } from "@/lib/prefs";
import { actorOf, type PreviewState } from "@/preview/runtime";

type SectionId =
  | "profile"
  | "appearance"
  | "notifications"
  | "accessibility"
  | "language"
  | "shortcuts"
  | "security";

const SECTIONS: { id: SectionId; label: string; icon: LucideIcon }[] = [
  { id: "profile", label: "Profile", icon: User },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "accessibility", label: "Accessibility", icon: Accessibility },
  { id: "language", label: "Language & region", icon: Globe },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "security", label: "Security", icon: ShieldCheck },
];

export const SHORTCUTS: { keys: string[]; action: string }[] = [
  { keys: ["⌘", "K"], action: "Open search (Ctrl K on Windows and Linux)" },
  { keys: ["["], action: "Collapse or expand the sidebar" },
  { keys: ["⌘", ","], action: "Open personal settings (Ctrl , on Windows and Linux)" },
  { keys: ["?"], action: "Show keyboard shortcuts" },
  { keys: ["Esc"], action: "Close a dialog, menu or search" },
];

function Row({ label, hint, control }: { label: string; hint?: ReactNode; control: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="setting-text">
        <p className="setting-label">{label}</p>
        {hint ? <p className="setting-hint">{hint}</p> : null}
      </div>
      <div className="setting-control">{control}</div>
    </div>
  );
}

/**
 * Personal preferences for the signed-in staff member: display only, stored in this browser.
 * Platform-wide configuration is the governed registry (Configuration), never this dialog.
 */
export function SettingsDialog({
  open,
  onClose,
  state,
  initial = "profile",
}: {
  open: boolean;
  onClose: () => void;
  state: PreviewState;
  initial?: SectionId;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const prefs = usePrefs();
  const me = actorOf(state);
  const [section, setSection] = useState<SectionId>(initial);
  const [q, setQ] = useState("");

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setSection(initial);
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open, initial]);

  const rows: { section: SectionId; keywords: string; node: ReactNode }[] = [
    {
      section: "profile",
      keywords: "name email role principal identity",
      node: (
        <div className="profile-card" key="profile">
          <Avatar name={me.name} />
          <div className="min-w-0">
            <p className="font-medium">{me.name}</p>
            <p className="mono subtle break-anywhere" style={{ fontSize: "var(--af-text-xs)" }}>
              {me.email}
            </p>
            <p className="chip-list" style={{ marginTop: "0.375rem" }}>
              {me.roles.map((r) => (
                <Badge key={r} tone="accent">
                  {ROLES[r].label}
                </Badge>
              ))}
            </p>
          </div>
        </div>
      ),
    },
    {
      section: "profile",
      keywords: "principal id identifier",
      node: (
        <Row
          key="pid"
          label="Principal identifier"
          control={<span className="mono">{me.id}</span>}
        />
      ),
    },
    {
      section: "profile",
      keywords: "name email change edit",
      node: (
        <Row
          key="edit"
          label="Name and email"
          hint="Managed by the staff identity realm (3B, 3C). Roles change only through governed grants."
          control={<span className="subtle">Read-only</span>}
        />
      ),
    },
    {
      section: "appearance",
      keywords: "theme dark light system color",
      node: (
        <Row
          key="theme"
          label="Theme"
          hint="System follows your operating system."
          control={
            <SegmentedControl
              name="settings-theme"
              legend="Theme"
              value={prefs["ui.theme"]}
              options={[
                { value: "dark", label: "Dark" },
                { value: "light", label: "Light" },
                { value: "system", label: "System" },
              ]}
              onChange={(v) => setPref("ui.theme", v)}
            />
          }
        />
      ),
    },
    {
      section: "appearance",
      keywords: "density compact comfortable rows tables spacing",
      node: (
        <Row
          key="density"
          label="Display density"
          hint="Applies to tables and lists."
          control={
            <SegmentedControl
              name="settings-density"
              legend="Display density"
              value={prefs["ui.density"]}
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
              onChange={(v) => setPref("ui.density", v)}
            />
          }
        />
      ),
    },
    {
      section: "appearance",
      keywords: "sidebar collapsed navigation rail",
      node: (
        <Row
          key="sidebar"
          label="Collapse the sidebar"
          hint="Icons only, with labels on hover and focus. Shortcut: ["
          control={
            <Switch
              label="Collapse the sidebar"
              checked={prefs["ui.sidebar.collapsed"]}
              onCheckedChange={(v) => setPref("ui.sidebar.collapsed", v)}
            />
          }
        />
      ),
    },
    ...NOTIFY_CATEGORIES.map((c) => ({
      section: "notifications" as SectionId,
      keywords: `notifications bell ${c.label.toLowerCase()}`,
      node: (
        <Row
          key={c.id}
          label={c.label}
          control={
            <Switch
              label={`Show ${c.label.toLowerCase()} in the notification list`}
              checked={!prefs["notify.muted"].includes(c.id)}
              onCheckedChange={(on) =>
                setPref(
                  "notify.muted",
                  on
                    ? prefs["notify.muted"].filter((x) => x !== c.id)
                    : [...prefs["notify.muted"], c.id],
                )
              }
            />
          }
        />
      ),
    })),
    {
      section: "notifications",
      keywords: "email delivery notifications",
      node: (
        <Row
          key="email"
          label="Email and out-of-band delivery"
          hint="Out-of-band notices for class B actions are required by policy and cannot be turned off. Delivery arrives with 3C."
          control={<span className="subtle">Not available yet</span>}
        />
      ),
    },
    {
      section: "accessibility",
      keywords: "motion animation reduce transitions",
      node: (
        <Row
          key="motion"
          label="Reduce motion"
          hint="Turns off transitions. The system setting is always respected."
          control={
            <Switch
              label="Reduce motion"
              checked={prefs["ui.motion"] === "reduce"}
              onCheckedChange={(v) => setPref("ui.motion", v ? "reduce" : "system")}
            />
          }
        />
      ),
    },
    {
      section: "accessibility",
      keywords: "links underline",
      node: (
        <Row
          key="links"
          label="Underline links"
          hint="Underlines every link, not only on hover."
          control={
            <Switch
              label="Underline links"
              checked={prefs["ui.links.underline"]}
              onCheckedChange={(v) => setPref("ui.links.underline", v)}
            />
          }
        />
      ),
    },
    {
      section: "language",
      keywords: "language english locale",
      node: (
        <Row
          key="lang"
          label="Language"
          hint="Other languages arrive with localization (11A)."
          control={<span>English</span>}
        />
      ),
    },
    {
      section: "language",
      keywords: "time zone utc dates",
      node: (
        <Row
          key="tz"
          label="Time zone"
          hint="Staff timestamps are always shown in UTC so records compare across regions."
          control={<span className="mono">UTC</span>}
        />
      ),
    },
    {
      section: "language",
      keywords: "date format iso",
      node: <Row key="df" label="Date format" control={<span className="mono">YYYY-MM-DD</span>} />,
    },
    {
      section: "shortcuts",
      keywords: "keyboard shortcuts keys",
      node: (
        <ul className="shortcut-list" key="shortcuts">
          {SHORTCUTS.map((s) => (
            <li key={s.action}>
              <span>{s.action}</span>
              <span className="kbd-group">
                {s.keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      ),
    },
    {
      section: "security",
      keywords: "passkey authenticator mfa",
      node: (
        <Row
          key="auth"
          label="Authenticators"
          hint="Phishing-resistant authenticators are enrolled with the staff identity provider (3B). The console never handles a credential."
          control={<span className="subtle">Managed by the provider</span>}
        />
      ),
    },
    {
      section: "security",
      keywords: "step-up verification",
      node: (
        <Row
          key="stepup"
          label="Step-up verification"
          hint="Required before every consequential action."
          control={
            <Link href="/auth/step-up" onClick={onClose}>
              Preview the flow
            </Link>
          }
        />
      ),
    },
    {
      section: "security",
      keywords: "sign out session",
      node: (
        <Row
          key="signout"
          label="Sessions"
          hint="Staff sessions are separate from any customer session, with their own audience."
          control={
            <Link href="/auth/signed-out" onClick={onClose}>
              Sign out (preview)
            </Link>
          }
        />
      ),
    },
  ];

  const needle = q.trim().toLowerCase();
  const visible = needle
    ? rows.filter((r) =>
        `${r.keywords} ${SECTIONS.find((s) => s.id === r.section)?.label ?? ""}`
          .toLowerCase()
          .includes(needle),
      )
    : rows.filter((r) => r.section === section);
  const current = SECTIONS.find((s) => s.id === section)!;

  return (
    <dialog
      ref={ref}
      className="settings-dialog"
      aria-labelledby="settings-title"
      onClose={() => {
        setQ("");
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <h2 id="settings-title" className="settings-title">
            Settings
          </h2>
          <label className="grid-search settings-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search settings"
              aria-label="Search settings"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <ul>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="settings-tab"
                  aria-current={!needle && s.id === section ? "page" : undefined}
                  onClick={() => {
                    setQ("");
                    setSection(s.id);
                  }}
                >
                  <s.icon size={15} aria-hidden="true" /> {s.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section className="settings-body" aria-label={needle ? "Search results" : current.label}>
          <header className="settings-head">
            <h3>{needle ? `Results for “${q.trim()}”` : current.label}</h3>
            <button
              type="button"
              className="icon-button"
              aria-label="Close settings"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <div className="settings-rows">
            {visible.length ? (
              visible.map((r) => r.node)
            ) : (
              <p className="muted">No setting matches.</p>
            )}
          </div>
          {!needle && section === "appearance" ? (
            <div className="settings-foot">
              <Button size="sm" variant="ghost" onClick={resetPrefs}>
                Reset preferences to defaults
              </Button>
            </div>
          ) : null}
          <p className="settings-note">
            Personal preferences, stored in this browser. Platform settings are in{" "}
            <Link href="/configuration" onClick={onClose}>
              Configuration
            </Link>
            .
          </p>
        </section>
      </div>
    </dialog>
  );
}
