"use client";

import { ChevronDown, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { Wordmark } from "@/components/brand/Logo";
import { buttonClasses } from "@/components/ui/Button";
import { primaryNav } from "@/content/routes";
import type { NavLink } from "@/content/types";
import { cn } from "@/lib/cn";
import { ThemeToggle } from "./ThemeToggle";

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function DesktopMenu({
  label,
  links,
  open,
  onOpenChange,
  pathname,
}: {
  label: string;
  links: NavLink[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pathname: string;
}) {
  const panelId = useId();
  const closeTimer = useRef<number | undefined>(undefined);
  // True from the moment the mouse opens the menu by pointing until the first click on the button.
  const openedByPointing = useRef(false);
  const active = links.some((l) => isActive(pathname, l.href));

  const openNow = () => {
    window.clearTimeout(closeTimer.current);
    onOpenChange(true);
  };
  const closeSoon = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => onOpenChange(false), 140);
  };
  // Pointing at the button opens the menu, so the click that follows must not close it again. The
  // next click does. A key press on the button (detail 0) always switches.
  const onButtonClick = (e: MouseEvent) => {
    const keep = openedByPointing.current && e.detail > 0;
    openedByPointing.current = false;
    if (keep) openNow();
    else onOpenChange(!open);
  };

  return (
    <li
      className="relative"
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        if (!open) openedByPointing.current = true;
        openNow();
      }}
      onPointerLeave={(e) => e.pointerType === "mouse" && closeSoon()}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onButtonClick}
        className={cn(
          "inline-flex h-9 items-center gap-1 rounded-full px-3 text-[13.5px] transition-colors hover:bg-surface-2/70 hover:text-fg",
          open || active ? "text-fg" : "text-muted",
        )}
      >
        {label}
        <ChevronDown
          aria-hidden="true"
          className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
          strokeWidth={1.8}
        />
      </button>
      <div
        id={panelId}
        hidden={!open}
        className="absolute top-full -left-3 z-[var(--af-z-overlay)] w-[min(560px,90vw)] pt-3"
      >
        <ul className="grid origin-top-left animate-menu-in grid-cols-2 gap-1 rounded-2xl border border-line-strong bg-bg-raised/95 p-2 shadow-lg backdrop-blur-xl">
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                onClick={() => onOpenChange(false)}
                aria-current={pathname === link.href ? "page" : undefined}
                className="block rounded-xl px-3.5 py-3 transition-colors hover:bg-surface-2 aria-[current=page]:bg-surface-2"
              >
                <span className="block text-sm font-medium text-fg">{link.label}</span>
                {link.description ? (
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted">
                    {link.description}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

export function SiteHeader() {
  const pathname = usePathname() ?? "/";
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const mobilePanelId = useId();

  const closeAll = useCallback(() => {
    setOpenMenu(null);
    setMobileOpen(false);
  }, []);

  // Close menus on navigation (render-time adjustment rather than an effect).
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpenMenu(null);
    setMobileOpen(false);
  }

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Escape closes any open menu and returns focus to the control that opened it (FR-WEB-003);
  // outside click closes desktop dropdowns.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const menuButton = menuButtonRef.current;
      const mobileWasOpen = menuButton?.getAttribute("aria-expanded") === "true";
      const nav = navRef.current;
      const openTrigger = nav?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
      const focusInNav = nav?.contains(document.activeElement) ?? false;
      closeAll();
      if (mobileWasOpen) menuButton?.focus();
      else if (openTrigger && focusInNav) openTrigger.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [closeAll]);

  // While the mobile menu is open it behaves as a modal: the page behind it cannot scroll, and
  // everything outside the header is inert, so Tab and screen readers stay in the menu.
  useEffect(() => {
    if (!mobileOpen) return;
    document.documentElement.style.overflow = "hidden";
    const header = headerRef.current;
    const made: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el === header || el.tagName === "SCRIPT" || el.hasAttribute("inert")) continue;
      el.setAttribute("inert", "");
      made.push(el);
    }
    // The panel is hidden at the lg breakpoint (64rem); close it there so the page never stays inert.
    const wide = window.matchMedia("(min-width: 64rem)");
    const onWide = () => {
      if (wide.matches) setMobileOpen(false);
    };
    wide.addEventListener("change", onWide);
    return () => {
      wide.removeEventListener("change", onWide);
      document.documentElement.style.overflow = "";
      for (const el of made) el.removeAttribute("inert");
    };
  }, [mobileOpen]);

  return (
    <header
      ref={headerRef}
      className={cn(
        "sticky top-0 z-[var(--af-z-header)] border-b transition-colors duration-300",
        scrolled || mobileOpen
          ? "border-line bg-bg/80 backdrop-blur-xl backdrop-saturate-150"
          : "border-transparent bg-transparent",
      )}
    >
      <div className="mx-auto flex h-16 max-w-[var(--af-container-wide)] items-center gap-6 px-5 sm:px-8">
        <Link href="/" aria-label="AgentForge home" className="rounded-md">
          <Wordmark />
        </Link>

        <nav ref={navRef} aria-label="Primary" className="hidden flex-1 lg:block">
          <ul className="flex items-center gap-0.5">
            {primaryNav.map((item) =>
              "links" in item && item.links ? (
                <DesktopMenu
                  key={item.label}
                  label={item.label}
                  links={item.links}
                  pathname={pathname}
                  open={openMenu === item.label}
                  // A menu closes only itself: its delayed close must not close the next one.
                  onOpenChange={(o) =>
                    setOpenMenu((now) => (o ? item.label : now === item.label ? null : now))
                  }
                />
              ) : (
                <li key={item.label}>
                  <Link
                    href={item.href!}
                    aria-current={isActive(pathname, item.href!) ? "page" : undefined}
                    className="inline-flex h-9 items-center rounded-full px-3 text-[13.5px] text-muted transition-colors hover:bg-surface-2/70 hover:text-fg aria-[current=page]:text-fg"
                  >
                    {item.label}
                  </Link>
                </li>
              ),
            )}
            <li>
              <Link
                href="/docs"
                aria-current={isActive(pathname, "/docs") ? "page" : undefined}
                className="inline-flex h-9 items-center rounded-full px-3 text-[13.5px] text-muted transition-colors hover:bg-surface-2/70 hover:text-fg aria-[current=page]:text-fg"
              >
                Docs
              </Link>
            </li>
          </ul>
        </nav>

        <div className="ml-auto flex items-center gap-1.5 lg:ml-0">
          <ThemeToggle />
          <Link
            href="/signin"
            className="hidden h-9 items-center rounded-full px-3 text-[13.5px] text-muted transition-colors hover:bg-surface-2/70 hover:text-fg sm:inline-flex"
          >
            Sign in
          </Link>
          <Link href="/early-access" className={buttonClasses("primary", "sm")}>
            Early access
          </Link>
          <button
            ref={menuButtonRef}
            type="button"
            className="inline-flex size-9 items-center justify-center rounded-full text-fg hover:bg-surface-2 lg:hidden"
            aria-expanded={mobileOpen}
            aria-controls={mobilePanelId}
            onClick={() => setMobileOpen((o) => !o)}
          >
            <span className="sr-only">{mobileOpen ? "Close menu" : "Open menu"}</span>
            {mobileOpen ? (
              <X aria-hidden="true" className="size-5" strokeWidth={1.7} />
            ) : (
              <Menu aria-hidden="true" className="size-5" strokeWidth={1.7} />
            )}
          </button>
        </div>
      </div>

      {/* Mobile and tablet navigation */}
      <div
        id={mobilePanelId}
        hidden={!mobileOpen}
        className="h-[calc(100dvh-4rem)] overflow-y-auto border-t border-line bg-bg lg:hidden"
      >
        <nav
          aria-label="Mobile"
          className="mx-auto max-w-[var(--af-container)] animate-menu-in px-5 pt-4 pb-16 sm:px-8"
        >
          {primaryNav.map((item) =>
            "links" in item && item.links ? (
              <div key={item.label} className="border-b border-line py-4">
                <p className="text-eyebrow mb-2">{item.label}</p>
                <ul className="grid gap-0.5 sm:grid-cols-2">
                  {item.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        aria-current={pathname === link.href ? "page" : undefined}
                        className="block rounded-lg py-2.5 text-[15px] text-fg aria-[current=page]:text-accent"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
          <ul className="grid gap-0.5 border-b border-line py-4">
            {[
              { label: "Enterprise", href: "/enterprise" },
              { label: "Pricing", href: "/pricing" },
              { label: "Trust", href: "/trust" },
              { label: "Contact", href: "/contact" },
            ].map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={pathname === link.href ? "page" : undefined}
                  className="block py-2.5 text-[15px] text-fg aria-[current=page]:text-accent"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Link href="/signin" className={buttonClasses("secondary", "lg")}>
              Sign in
            </Link>
            <Link href="/early-access" className={buttonClasses("primary", "lg")}>
              Early access
            </Link>
          </div>
        </nav>
      </div>
    </header>
  );
}
