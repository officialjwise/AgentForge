"use client";

import { LogOut, Moon, Sun } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Avatar } from "@agentforge/ui/react";
import type { Problem } from "@/api/problem";
import { heldRoles, mayRead, type StaffMe } from "@/api/roles";
import { signOut } from "@/api/session";
import type { PanelId } from "@/domain/panels";
import { ROLES } from "@/domain/roles";
import { useEnvironment } from "@/lib/environment";
import { openPage } from "@/lib/open-page";
import { setPref, usePrefs } from "@/lib/prefs";
import { Frame } from "../shell/Frame";

/** The walkthroughs are pages of the fixture preview; the real sign-in replaces them. */
export const HIDDEN_PANELS: readonly PanelId[] = ["walkthroughs"];

/**
 * Pages that the API lets somebody read although the rows of the matrix behind the page name none
 * of their roles: the Security Administrator reads the staff and changes nobody.
 */
export const alsoReadable = (me: StaffMe): readonly PanelId[] =>
  mayRead(me, "staff.read") ? ["staff"] : [];

function roleNames(me: StaffMe): string {
  return (
    heldRoles(me)
      .map((r) => ROLES[r].label)
      .join(", ") || "No active role"
  );
}

function AccountMenu({ me, name }: { me: StaffMe; name: string }) {
  const light = usePrefs()["ui.theme"] === "light";
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function leave() {
    if (pending) return;
    setPending(true);
    setProblem(null);
    const result = await signOut();
    if ("next" in result) return openPage(result.next);
    setProblem(result.problem);
    setPending(false);
  }

  return (
    <div>
      <div className="account-head">
        <Avatar name={name} />
        <div className="min-w-0">
          <p className="font-medium truncate">{name}</p>
          {me.email && me.email !== name ? <p className="menu-sub truncate">{me.email}</p> : null}
          <p className="menu-sub">{roleNames(me)}</p>
        </div>
      </div>
      <div className="menu-sep" />
      <div role="menu" aria-label="Account">
        <button
          type="button"
          role="menuitem"
          className="menu-item"
          data-menu-item
          onClick={() => setPref("ui.theme", light ? "dark" : "light")}
        >
          {light ? <Moon size={15} aria-hidden="true" /> : <Sun size={15} aria-hidden="true" />}{" "}
          {light ? "Dark theme" : "Light theme"}
        </button>
        <button
          type="button"
          role="menuitem"
          className="menu-item"
          data-menu-item
          aria-disabled={pending || undefined}
          onClick={() => void leave()}
        >
          <LogOut size={15} aria-hidden="true" /> {pending ? "Signing out…" : "Sign out"}
        </button>
      </div>
      {problem ? (
        <p role="alert" className="preview-note">
          You may still be signed in: the console got no confirmation. Try again.
          {problem.reference ? (
            <>
              {" "}
              Reference: <span className="mono break-anywhere">{problem.reference}</span>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/** The console around a page of the integrated build, for the staff member the API named. */
export function LiveShell({ me, children }: { me: StaffMe; children: ReactNode }) {
  const environment = useEnvironment();
  const name = me.name ?? me.email ?? "Staff member";
  return (
    <Frame
      band={environment}
      roles={heldRoles(me)}
      hidden={HIDDEN_PANELS}
      also={alsoReadable(me)}
      account={{ name, detail: roleNames(me), menu: () => <AccountMenu me={me} name={name} /> }}
    >
      {children}
    </Frame>
  );
}
