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

function focusableIn(dialog: HTMLDialogElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE)).filter(
    (el) =>
      !el.closest("[inert]") &&
      !el.closest("fieldset[disabled]") &&
      (el.getClientRects().length > 0 || el === document.activeElement),
  );
}

/** The last open modal dialog in document order is the one on top. */
function isTopmostModal(dialog: HTMLDialogElement): boolean {
  let modals: HTMLDialogElement[] = [];
  try {
    modals = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog:modal"));
  } catch {
    // An engine without :modal support; fall through.
  }
  // Where :modal is unsupported or matches nothing (a showModal shim), every open dialog counts.
  if (modals.length === 0)
    modals = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]"));
  return modals.length > 0 && modals[modals.length - 1] === dialog;
}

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

  // A modal <dialog> makes the page inert, but Chromium still lets Tab leave for the browser's own
  // controls. Wrap Tab and Shift+Tab between the first and last focusable element, listening on the
  // document in the capture phase so a Tab pressed after focus has already left (to the body or the
  // browser and back) also returns into the dialog. Only the topmost open modal dialog acts.
  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !dialog.open || !isTopmostModal(dialog)) return;
      const items = focusableIn(dialog);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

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
      onClose={(event) => {
        // React passes a nested dialog's close event on to this handler: act only on our own.
        if (event.target !== event.currentTarget) return;
        if (opener.current instanceof HTMLElement) opener.current.focus();
        onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop (the dialog element itself) dismisses.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="af-dialog-body">{children}</div>
      {actions ? <div className="af-dialog-actions">{actions}</div> : null}
    </dialog>
  );
}
