"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { matchOrgRoute } from "@/preview/routes";
import {
  LEGACY_ACCOUNT_LOCATIONS,
  legacyOrgLocation,
  parseLocation,
  withSettings,
  type SettingsLocation,
} from "@/preview/settings-nav";

/**
 * Settings opens as a dialog over the current page. Its section is part of the URL (`?settings=`),
 * written with the native History API so Next.js keeps the page underneath mounted: the task draft,
 * filters, scroll position and open diff stay exactly as they were. Back and Forward move between
 * sections, a refresh reopens the same section, and a link to a former settings page (for example
 * /northwind/billing/invoices) opens the dialog instead of leaving the page.
 *
 * Unsaved edits: the open section registers its dirty form here. Closing, moving to another section,
 * leaving through a link, Back or Forward first ask Save, Discard or Keep editing, inside the same
 * dialog. A refresh asks the browser's own question.
 */

export interface DirtyForm {
  /** What has unsaved edits, for the question, e.g. "General". */
  label: string;
  /** Validates and saves; returns false (and shows the errors) when it cannot. */
  save: () => boolean;
  discard: () => void;
}

export interface GuardRequest {
  label: string;
  save: () => void;
  discard: () => void;
  keep: () => void;
}

interface SettingsNavValue {
  /** The `?settings=` value, or null when the dialog is closed. */
  raw: string | null;
  location: SettingsLocation | null;
  open: (location: string, target?: string | null) => void;
  close: () => void;
  /** Runs `proceed` now, or after the person answers the unsaved-changes question. */
  guarded: (proceed: () => void) => void;
  /** Registers (or, with null, clears) one form's unsaved edits under a stable id. */
  setDirty: (id: string, form: DirtyForm | null) => void;
  guard: GuardRequest | null;
  /** The element to reveal after the next section renders (from settings search). */
  takeTarget: () => string | null;
  /** True when the dialog is showing a section other than the URL's, until a guard question is answered. */
  held: boolean;
}

const Ctx = createContext<SettingsNavValue | null>(null);

export function useSettingsNav(): SettingsNavValue {
  const value = useContext(Ctx);
  if (!value) throw new Error("useSettingsNav must be used inside SettingsNavProvider");
  return value;
}

function push(location: string | null) {
  window.history.pushState(
    null,
    "",
    withSettings(window.location.pathname, window.location.search, location),
  );
}

/** The dialog location a same-origin link means, or null when the link is an ordinary page. */
export function linkSettingsLocation(
  url: URL,
  currentPath: string,
  orgSlug: string,
): string | null {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] === "account" && segments.length === 2)
    return LEGACY_ACCOUNT_LOCATIONS[segments[1]!] ?? null;
  if (url.pathname === currentPath && url.searchParams.has("settings"))
    return url.searchParams.get("settings") ?? "";
  if (segments[0] !== orgSlug) return null;
  const match = matchOrgRoute(segments.slice(1));
  return match ? legacyOrgLocation(match) : null;
}

export function SettingsNavProvider({
  orgSlug,
  children,
}: {
  orgSlug: string;
  children: ReactNode;
}) {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const urlRaw = search.get("settings");
  // Every form in the open section with unsaved edits, by id. Several can be dirty at once.
  const forms = useRef(new Map<string, DirtyForm>());
  const target = useRef<string | null>(null);
  const shown = useRef<string | null>(urlRaw);
  const [guard, setGuard] = useState<GuardRequest | null>(null);
  // A section kept on screen after Back or Forward while it had unsaved edits.
  const [hold, setHold] = useState<{ raw: string | null } | null>(null);
  const raw = hold ? hold.raw : urlRaw;

  useEffect(() => {
    shown.current = raw;
  }, [raw]);

  const ask = useCallback((proceed: () => void, onKeep?: () => void) => {
    const pending = [...forms.current.entries()];
    if (pending.length === 0) {
      proceed();
      return;
    }
    setGuard({
      label: pending.map(([, f]) => f.label).join(", "),
      save: () => {
        let ok = true;
        for (const [id, f] of pending) {
          if (f.save()) forms.current.delete(id);
          else ok = false;
        }
        setGuard(null);
        if (ok) proceed();
      },
      discard: () => {
        for (const [id, f] of pending) {
          f.discard();
          forms.current.delete(id);
        }
        setGuard(null);
        proceed();
      },
      keep: () => {
        setGuard(null);
        onKeep?.();
      },
    });
  }, []);

  // Back and Forward while a section has unsaved edits: keep it on screen and ask.
  useEffect(() => {
    const onPop = () => {
      const next = new URLSearchParams(window.location.search).get("settings");
      const kept = shown.current;
      if (forms.current.size === 0 || next === kept) return;
      setHold({ raw: kept });
      ask(
        () => setHold(null),
        () => {
          push(kept);
          setHold(null);
        },
      );
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      if (forms.current.size > 0) event.preventDefault();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [ask]);

  const value = useMemo<SettingsNavValue>(
    () => ({
      raw,
      location: parseLocation(raw),
      open: (location, t = null) =>
        ask(() => {
          target.current = t;
          if (location !== shown.current) push(location);
        }),
      close: () => ask(() => push(null)),
      guarded: (proceed) => ask(proceed),
      setDirty: (id, form) => {
        if (form) forms.current.set(id, form);
        else forms.current.delete(id);
      },
      guard,
      takeTarget: () => {
        const t = target.current;
        target.current = null;
        return t;
      },
      held: hold !== null,
    }),
    [raw, ask, guard, hold],
  );

  /**
   * Links anywhere in the workspace: a former settings page opens the dialog in place; any other
   * page link asks first when the open section has unsaved edits.
   */
  const onClickCapture = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const anchor = (event.target as Element).closest?.("a[href]");
    // Settings links handle themselves (they carry the element to reveal).
    if (
      !(anchor instanceof HTMLAnchorElement) ||
      anchor.target === "_blank" ||
      anchor.hasAttribute("download") ||
      anchor.hasAttribute("data-settings-link")
    )
      return;
    const url = new URL(anchor.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    if (url.hash && url.pathname === pathname && !url.searchParams.has("settings")) return;
    const location = linkSettingsLocation(url, pathname, orgSlug);
    if (location !== null) {
      event.preventDefault();
      event.stopPropagation();
      value.open(location);
      return;
    }
    if (raw !== null && forms.current.size > 0) {
      event.preventDefault();
      event.stopPropagation();
      ask(() => router.push(`${url.pathname}${url.search}`));
    }
  };

  return (
    <Ctx.Provider value={value}>
      <div className="contents" onClickCapture={onClickCapture}>
        {children}
      </div>
    </Ctx.Provider>
  );
}

/**
 * Registers a form's unsaved state with the dialog while it is dirty. Returns `release`, which a form
 * calls when it has just saved and moves on in the same handler: the registration would otherwise
 * last until the next render and make that move ask about edits that are already saved.
 */
export function useUnsavedChanges(isDirty: boolean, form: DirtyForm): () => void {
  const { setDirty } = useSettingsNav();
  const id = useId();
  const latest = useRef(form);
  useEffect(() => {
    latest.current = form;
  });
  useEffect(() => {
    if (!isDirty) return;
    setDirty(id, {
      label: form.label,
      save: () => latest.current.save(),
      discard: () => latest.current.discard(),
    });
    return () => setDirty(id, null);
  }, [isDirty, setDirty, id, form.label]);
  return useCallback(() => setDirty(id, null), [setDirty, id]);
}
