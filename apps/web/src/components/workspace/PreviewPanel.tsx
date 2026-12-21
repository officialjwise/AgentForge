"use client";

import { FlaskConical, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PREVIEW_ROLES, ROLE_LABELS, ROLE_SUMMARIES } from "@/preview/capabilities";
import { DATA_STATES, useOrgContext, type DataState } from "@/preview/context";
import { MISSING_BRAND_ASSETS } from "@/preview/identity-providers";
import type { EntryDef } from "@/preview/routes";
import { useStore } from "@/preview/store";

const STATE_LABELS: Record<DataState, string> = {
  populated: "Sample data",
  empty: "Empty",
  loading: "Loading",
  error: "Error",
  stress: "Long values",
};

export const AUTH_SCREENS: readonly { href: string; label: string }[] = [
  { href: "/auth/sign-in", label: "Sign in" },
  { href: "/auth/sign-up", label: "Create account" },
  { href: "/auth/verify-email", label: "Verify email" },
  { href: "/auth/recover", label: "Account recovery" },
  { href: "/auth/mfa", label: "MFA challenge" },
  { href: "/auth/mfa-recovery", label: "MFA recovery" },
  { href: "/auth/invitation/orbit-sample", label: "Invitation" },
  { href: "/auth/select-organization", label: "Choose organization" },
  { href: "/auth/create-organization", label: "Create organization" },
  { href: "/auth/access-denied", label: "Access denied" },
  { href: "/auth/session-expired", label: "Session expired" },
  { href: "/auth/signed-out", label: "Signed out" },
];

/**
 * The preview indicator and its controls. Only the small "Preview · Sample data" button is always
 * visible; the role and data selectors, signed-out screens, simulations and implementation notes sit
 * in a panel that is closed by default and closes again on navigation. It exists only in preview
 * builds. The role chooses what the sample screens show; it is not authorization.
 */
export function PreviewPanel({ entry }: { entry: EntryDef | null }) {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  // Open for one page: navigating to another path closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      const t = event.target as Node;
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpenOn(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function close() {
    setOpenOn(null);
    buttonRef.current?.focus();
  }

  function replaceParams(update: (q: URLSearchParams) => void) {
    const q = new URLSearchParams(search.toString());
    update(q);
    const qs = q.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  }

  return (
    <div className="preview-anchor">
      <button
        ref={buttonRef}
        type="button"
        className="preview-pill"
        aria-expanded={open}
        aria-controls="preview-panel"
        onClick={() => setOpenOn(open ? null : pathname)}
      >
        <FlaskConical size={13} aria-hidden="true" />
        <span>Preview</span>
        <span aria-hidden="true" className="preview-pill-sep">·</span>
        <span>{ctx.state === "populated" ? "Sample data" : STATE_LABELS[ctx.state]}</span>
      </button>
      <div
        ref={panelRef}
        id="preview-panel"
        role="region"
        aria-label="Preview controls"
        className="preview-panel"
        hidden={!open}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
        }}
      >
        {open ? (
          <>
            <div className="preview-panel-head">
              <p className="font-medium" style={{ margin: 0 }}>Preview controls</p>
              <button type="button" className="icon-button" aria-label="Close preview controls" onClick={close}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <p className="text-sm muted" style={{ margin: 0 }}>
              Everything here runs on sample data in this browser tab. Nothing is sent anywhere, and a reload starts again from the sample state.
            </p>
            <div className="preview-grid">
              <label className="af-field">
                <span className="af-label">Role</span>
                <select
                  className="af-select"
                  value={ctx.role}
                  onChange={(e) => {
                    store.setRole(e.target.value as (typeof PREVIEW_ROLES)[number]);
                    replaceParams((q) => q.delete("as"));
                  }}
                >
                  {PREVIEW_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="af-field">
                <span className="af-label">Data</span>
                <select
                  className="af-select"
                  value={ctx.state}
                  onChange={(e) =>
                    replaceParams((q) => {
                      if (e.target.value === "populated") q.delete("state");
                      else q.set("state", e.target.value);
                    })
                  }
                >
                  {DATA_STATES.map((s) => (
                    <option key={s} value={s}>
                      {STATE_LABELS[s]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-xs muted" style={{ margin: 0 }}>
              <strong className="font-medium">{ROLE_LABELS[ctx.role]}:</strong> {ROLE_SUMMARIES[ctx.role]}
            </p>
            <div className="preview-group">
              <p className="preview-group-title">Simulate</p>
              <div className="flex flex-wrap gap-2">
                {ctx.org ? (
                  <button type="button" className="af-btn" data-variant="secondary" data-size="sm" onClick={() => store.simulateConcurrentEdit(ctx.org!.id)}>
                    Another admin saves settings
                  </button>
                ) : null}
                <button
                  type="button"
                  className="af-btn"
                  data-variant="secondary"
                  data-size="sm"
                  onClick={() => {
                    store.signOut("expired");
                    router.push(`/auth/session-expired?return=${encodeURIComponent(pathname)}`);
                  }}
                >
                  Session expiry
                </button>
                <button type="button" className="af-btn" data-variant="ghost" data-size="sm" onClick={() => store.resetData()}>
                  Reset sample data
                </button>
              </div>
            </div>
            <div className="preview-group">
              <p className="preview-group-title">Signed-out screens</p>
              <div className="flex flex-wrap gap-2">
                {AUTH_SCREENS.map((s) => (
                  <Link key={s.href} href={s.href} className="preview-chip">
                    {s.label}
                  </Link>
                ))}
              </div>
            </div>
            <div className="preview-group">
              <p className="preview-group-title">Implementation notes</p>
              <ul className="preview-notes">
                {entry ? (
                  <li>
                    {entry.label}: real data from {entry.apiOwner}; integration milestone {entry.milestone}.
                  </li>
                ) : null}
                <li>Roles here only choose what the sample screens show. The server will decide every request.</li>
                <li>Missing approved brand assets: {MISSING_BRAND_ASSETS.join(", ")}. Their sign-in buttons show text only.</li>
              </ul>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
