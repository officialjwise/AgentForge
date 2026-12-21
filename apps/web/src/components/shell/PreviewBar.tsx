"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { FixtureLabel } from "@agentforge/ui/react";
import {
  FIXTURE_ROLES,
  FIXTURE_STATES,
  readPreview,
  withPreview,
  type PreviewParams,
} from "@/lib/preview";
import { messages } from "@/messages/en";

/**
 * The persistent "isolated fixture preview" marker and the controls that pick the synthetic role and
 * data state. Links, not scripts: each choice is a real URL, so a screenshot or a shared link
 * reproduces the exact state. These controls disappear when 3D-4 replaces the fixtures with the
 * authorized API; the real role then comes from the server session.
 */
function ControlGroup({
  label,
  options,
  current,
  hrefFor,
}: {
  label: string;
  options: readonly string[];
  current: string;
  hrefFor: (value: string) => string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span id={`pv-${label}`} className="text-xs font-medium muted">
        {label}
      </span>
      <ul className="flex flex-wrap gap-1" aria-labelledby={`pv-${label}`} style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {options.map((option) => (
          <li key={option}>
            <Link
              href={hrefFor(option)}
              aria-current={option === current ? "true" : undefined}
              scroll={false}
              className="inline-flex min-h-7 items-center rounded-md px-2.5 text-xs font-medium no-underline"
              style={{
                border: "1px solid var(--af-color-border-strong)",
                background: option === current ? "var(--af-color-surface-3)" : "transparent",
                color: option === current ? "var(--af-color-text)" : "var(--af-color-text-muted)",
              }}
            >
              {option}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PreviewBar() {
  const pathname = usePathname();
  const preview = readPreview(useSearchParams());
  const hrefFor = (patch: Partial<PreviewParams>) => withPreview(pathname, { ...preview, ...patch });

  return (
    <div className="preview-bar">
      <details>
        <summary className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-6 lg:px-8">
          <FixtureLabel>{messages.fixture.label}</FixtureLabel>
          <span className="text-xs" style={{ color: "var(--af-color-text)" }}>
            Viewing as <strong>{preview.role}</strong>, data state <strong>{preview.state}</strong>
          </span>
          <span className="text-xs underline" style={{ color: "var(--af-color-text)" }}>
            Preview controls
          </span>
        </summary>
        <div className="flex flex-col gap-3 px-4 pt-1 pb-3 sm:px-6 lg:px-8">
          <p className="text-xs" style={{ margin: 0, color: "var(--af-color-text)" }}>
            {messages.fixture.banner}
          </p>
          <div className="flex flex-wrap gap-x-8 gap-y-2">
            <ControlGroup
              label="Role"
              options={FIXTURE_ROLES}
              current={preview.role}
              hrefFor={(value) => hrefFor({ role: value as PreviewParams["role"] })}
            />
            <ControlGroup
              label="State"
              options={FIXTURE_STATES}
              current={preview.state}
              hrefFor={(value) => hrefFor({ state: value as PreviewParams["state"] })}
            />
          </div>
        </div>
      </details>
    </div>
  );
}
