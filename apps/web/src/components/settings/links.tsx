"use client";

import { ArrowLeft } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { withSettings } from "@/lib/settings-sections";
import { useSettingsNav } from "./settings-context";

/* Navigation inside the dialog ------------------------------------------------------------- */

/** A link to another place in the Settings dialog. A real URL, so it also works in a new tab. */
export function SettingsLink({
  to,
  target,
  children,
  ...rest
}: { to: string; target?: string; children: ReactNode } & Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href" | "target" | "onClick"
>) {
  const pathname = usePathname();
  const search = useSearchParams();
  const nav = useSettingsNav();
  return (
    <a
      {...rest}
      href={withSettings(pathname, search.toString(), to)}
      data-settings-link=""
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        nav.open(to, target ?? null);
      }}
    >
      {children}
    </a>
  );
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <SettingsLink to={to} className="sd-back-link">
      <ArrowLeft size={14} aria-hidden="true" /> {children}
    </SettingsLink>
  );
}
