"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "./classes";

/**
 * A switch with role="switch". Controlled: the parent owns `checked`. The label is required and is
 * the control's accessible name.
 */
export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled,
  id,
  describedBy,
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
  describedBy?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      className="af-switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
    />
  );
}

/**
 * A radio group rendered as a segmented control. Native radio inputs give arrow-key navigation and
 * one tab stop for free. Controlled.
 */
export function SegmentedControl<T extends string>({
  name,
  legend,
  value,
  options,
  onChange,
  disabled,
}: {
  name: string;
  legend: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (next: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }} disabled={disabled}>
      <legend className="af-sr-only">{legend}</legend>
      <div className="af-segmented">
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * A modal dialog on the native <dialog> element: the browser traps focus, makes the page inert and
 * closes on Escape. Focus returns to the opener when it closes.
 */
const DIALOG_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export function Dialog({
  open,
  onClose,
  titleId,
  children,
  actions,
  className,
}: {
  open: boolean;
  onClose: () => void;
  titleId: string;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={cx("af-dialog", className)}
      aria-labelledby={titleId}
      onClose={() => {
        if (opener.current instanceof HTMLElement) opener.current.focus();
        onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop (the dialog element itself) dismisses.
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        // A modal <dialog> makes the page inert, but Chromium still lets Tab leave for the browser's
        // own controls: wrap Tab and Shift+Tab between the first and last focusable element.
        if (event.key !== "Tab" || !ref.current) return;
        const items = Array.from(ref.current.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE)).filter(
          (el) => !el.closest("[inert]") && (el.getClientRects().length > 0 || el === document.activeElement),
        );
        if (items.length === 0) {
          event.preventDefault();
          return;
        }
        const first = items[0]!;
        const last = items[items.length - 1]!;
        const active = document.activeElement;
        if (event.shiftKey && (active === first || !ref.current.contains(active))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || !ref.current.contains(active))) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div className="af-dialog-body">{children}</div>
      {actions ? <div className="af-dialog-actions">{actions}</div> : null}
    </dialog>
  );
}
