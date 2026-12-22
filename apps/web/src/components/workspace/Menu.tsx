"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type MenuItem =
  | {
      type: "link";
      href: string;
      label: string;
      icon?: ReactNode;
      detail?: string;
      current?: boolean;
    }
  | {
      type: "action";
      label: string;
      onSelect: () => void;
      icon?: ReactNode;
      detail?: string;
      danger?: boolean;
      current?: boolean;
    }
  | { type: "separator" }
  | { type: "heading"; label: string };

/**
 * A menu button (WAI-ARIA menu pattern): Enter, Space or ArrowDown opens it and focuses the first
 * item; arrows, Home and End move; Escape closes and returns focus to the button; Tab closes; a click
 * outside closes. Items are links or actions; nothing in a menu is inert.
 */
export function MenuButton({
  label,
  labelledBy,
  children,
  items,
  className = "",
  align = "start",
  placement = "below",
  menuLabel,
  tip,
  id,
  invalid,
  describedBy,
}: {
  /**
   * Accessible name of the button, when its content does not give one. Prefer naming through the
   * content or `labelledBy`, so the name contains the visible text (WCAG 2.5.3, label in name).
   */
  label?: string;
  /** Ids of elements that name the button. */
  labelledBy?: string;
  children: ReactNode;
  items: readonly MenuItem[];
  className?: string;
  align?: "start" | "end";
  placement?: "below" | "above";
  menuLabel?: string;
  /** Tooltip text, shown on hover and focus when the label is hidden (the collapsed sidebar). */
  tip?: string;
  /** Id of the button, so a form error can move focus to it. */
  id?: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const focusables = () =>
    Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio]") ?? [],
    );

  useEffect(() => {
    if (!open) return;
    focusables()[0]?.focus();
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  function onMenuKey(event: React.KeyboardEvent) {
    const list = focusables();
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      list[(index + 1) % list.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      list[(index - 1 + list.length) % list.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      list[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      list[list.length - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div className="menu-anchor">
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className={className}
        data-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-tip={tip}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {children}
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={menuLabel ?? label}
          className="menu"
          data-align={align}
          data-placement={placement}
          onKeyDown={onMenuKey}
        >
          {items.map((item, i) => {
            if (item.type === "separator")
              return <div key={`sep-${i}`} role="separator" className="menu-separator" />;
            if (item.type === "heading")
              return (
                <div key={`h-${i}`} role="presentation" className="menu-heading">
                  {item.label}
                </div>
              );
            const content = (
              <>
                {item.icon ? (
                  <span className="menu-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{item.label}</span>
                  {item.detail ? (
                    <span className="menu-detail block truncate">{item.detail}</span>
                  ) : null}
                </span>
                {item.current ? (
                  <span className="menu-check" aria-hidden="true">
                    ✓
                  </span>
                ) : null}
              </>
            );
            if (item.type === "link") {
              return (
                <Link
                  key={item.href + item.label}
                  href={item.href}
                  role="menuitem"
                  className="menu-item"
                  aria-current={item.current ? "true" : undefined}
                  tabIndex={-1}
                  onClick={() => close(false)}
                >
                  {content}
                </Link>
              );
            }
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className="menu-item"
                data-danger={item.danger || undefined}
                aria-current={item.current ? "true" : undefined}
                tabIndex={-1}
                onClick={() => {
                  // Focus goes back to the menu button first (the menu button pattern), so an action
                  // that opens a dialog records the button as the place to return to. Leaving focus on
                  // the item lost it to the page when the menu unmounted.
                  close(true);
                  item.onSelect();
                }}
              >
                {content}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
