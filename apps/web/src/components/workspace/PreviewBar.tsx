"use client";

import { FlaskConical } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PREVIEW_ROLES, ROLE_LABELS, ROLE_SUMMARIES } from "@/preview/capabilities";
import { DATA_STATES, useOrgContext, type DataState } from "@/preview/context";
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
  { href: "/auth/access-denied", label: "Access denied" },
  { href: "/auth/session-expired", label: "Session expired" },
  { href: "/auth/signed-out", label: "Signed out" },
];

/**
 * The discreet, persistent preview indicator and the fixture controls: preview role, data state,
 * signed-out screens and a reset of the sample data. It exists only in preview builds. The role it
 * sets chooses what the fixture screens show; it is not authorization.
 */
export function PreviewBar() {
  const ctx = useOrgContext();
  const store = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const [more, setMore] = useState(false);

  function replaceParams(update: (q: URLSearchParams) => void) {
    const q = new URLSearchParams(search.toString());
    update(q);
    const qs = q.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  }

  return (
    <div className="preview-bar" role="region" aria-label="Preview controls">
      <div className="preview-bar-row">
        <span className="af-fixture-label">
          <FlaskConical size={13} aria-hidden="true" />
          Full-workspace preview · synthetic data
        </span>
        <label className="preview-control">
          <span>Role</span>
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
        <label className="preview-control">
          <span>Data</span>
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
        <button type="button" className="preview-more" aria-expanded={more} aria-controls="preview-more" onClick={() => setMore((v) => !v)}>
          {more ? "Fewer controls" : "More controls"}
        </button>
      </div>
      <div id="preview-more" className="preview-bar-more" hidden={!more}>
        <p className="text-xs muted" style={{ margin: 0 }}>
          <strong>{ROLE_LABELS[ctx.role]}:</strong> {ROLE_SUMMARIES[ctx.role]} Every change you make here is simulated and kept only in this tab; nothing is sent anywhere.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs muted">Signed-out screens:</span>
          {AUTH_SCREENS.map((s) => (
            <Link key={s.href} href={s.href} className="preview-chip">
              {s.label}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="af-btn" data-variant="secondary" data-size="sm" onClick={() => store.resetData()}>
            Reset sample data
          </button>
          <button
            type="button"
            className="af-btn"
            data-variant="ghost"
            data-size="sm"
            onClick={() => {
              store.signOut("expired");
              router.push(`/auth/session-expired?return=${encodeURIComponent(pathname)}`);
            }}
          >
            Simulate session expiry
          </button>
        </div>
      </div>
    </div>
  );
}
