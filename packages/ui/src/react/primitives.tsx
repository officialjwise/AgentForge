import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { useId } from "react";
import { buttonProps, cx, type ButtonSize, type ButtonVariant } from "./classes";
import { AlertTriangleIcon, CheckCircleIcon, FlaskIcon, InfoIcon, XCircleIcon } from "./icons";

/* Button ---------------------------------------------------------------------------------- */

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** True while an action is pending. The button stays focusable, ignores clicks and is announced as busy. */
  pending?: boolean;
}

export function Button({
  variant,
  size,
  pending = false,
  className,
  type = "button",
  onClick,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      {...buttonProps({ variant, size, className })}
      aria-busy={pending || undefined}
      aria-disabled={pending || rest.disabled || undefined}
      onClick={(event) => {
        // Duplicate-submit protection: a pending button swallows further activations.
        if (pending) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

/* Badge ----------------------------------------------------------------------------------- */

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info" | "ember";

const toneIcon = {
  success: CheckCircleIcon,
  warning: AlertTriangleIcon,
  danger: XCircleIcon,
  info: InfoIcon,
} as const;

/** A status chip. Status tones always pair an icon with the text label, so color is never the only cue. */
export function Badge({
  tone = "neutral",
  children,
  className,
  ...rest
}: { tone?: BadgeTone; children: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  const Icon = tone in toneIcon ? toneIcon[tone as keyof typeof toneIcon] : null;
  return (
    <span className={cx("af-badge", className)} data-tone={tone} {...rest}>
      {Icon ? <Icon size={12} /> : null}
      {children}
    </span>
  );
}

/* Panel ----------------------------------------------------------------------------------- */

export function Panel({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section className={cx("af-panel", className)} {...rest} />;
}

export function PanelHeader({
  title,
  description,
  actions,
  headingLevel = 2,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  id?: string;
}) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className="af-panel-header">
      <div style={{ minWidth: 0, flex: "1 1 14rem" }}>
        <Heading id={id} className="af-panel-title">
          {title}
        </Heading>
        {description ? <p className="af-panel-description">{description}</p> : null}
      </div>
      {actions ? <div className="af-panel-actions">{actions}</div> : null}
    </div>
  );
}

export function PanelBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("af-panel-body", className)} {...rest} />;
}

/* Alert ----------------------------------------------------------------------------------- */

export type AlertTone = "info" | "success" | "warning" | "danger";

const alertIcon = {
  info: InfoIcon,
  success: CheckCircleIcon,
  warning: AlertTriangleIcon,
  danger: XCircleIcon,
} as const;

/**
 * An inline message. Danger and warning use role="alert" (announced at once); info and success use
 * role="status" (announced politely).
 */
export function Alert({
  tone = "info",
  title,
  children,
  actions,
}: {
  tone?: AlertTone;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const Icon = alertIcon[tone];
  return (
    <div
      className="af-alert"
      data-tone={tone}
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
    >
      <Icon className="af-alert-icon" size={16} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <p className="af-alert-title">{title}</p>
        {children ? <div className="af-alert-body">{children}</div> : null}
        {actions ? <div style={{ marginTop: "0.75rem" }}>{actions}</div> : null}
      </div>
    </div>
  );
}

/* Form fields ----------------------------------------------------------------------------- */

interface FieldShellProps {
  label: ReactNode;
  /** Keep the label for assistive technology but hide it visually (use only when a heading already names the control). */
  hideLabel?: boolean;
  hint?: ReactNode;
  /** An error message. Setting it marks the control invalid and links the message to it. */
  error?: ReactNode;
}

function FieldShell({
  label,
  hideLabel,
  hint,
  error,
  id,
  children,
}: FieldShellProps & {
  id: string;
  children: (aria: Record<string, string | boolean | undefined>) => ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="af-field">
      <label className={hideLabel ? "af-label af-sr-only" : "af-label"} htmlFor={id}>
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="af-hint">
          {hint}
        </p>
      ) : null}
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {error ? (
        <p id={errorId} className="af-error">
          <XCircleIcon size={14} style={{ flex: "none", marginTop: 1 }} />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  hideLabel,
  hint,
  error,
  mono,
  className,
  ...rest
}: FieldShellProps & { mono?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const generated = useId();
  const id = rest.id ?? generated;
  return (
    <FieldShell label={label} hideLabel={hideLabel} hint={hint} error={error} id={id}>
      {(aria) => (
        <input
          className={cx("af-input", className)}
          data-mono={mono ? "true" : undefined}
          {...aria}
          {...rest}
        />
      )}
    </FieldShell>
  );
}

export function TextAreaField({
  label,
  hideLabel,
  hint,
  error,
  className,
  ...rest
}: FieldShellProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const generated = useId();
  const id = rest.id ?? generated;
  return (
    <FieldShell label={label} hideLabel={hideLabel} hint={hint} error={error} id={id}>
      {(aria) => <textarea className={cx("af-textarea", className)} {...aria} {...rest} />}
    </FieldShell>
  );
}

export function SelectField({
  label,
  hideLabel,
  hint,
  error,
  className,
  children,
  ...rest
}: FieldShellProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const generated = useId();
  const id = rest.id ?? generated;
  return (
    <FieldShell label={label} hideLabel={hideLabel} hint={hint} error={error} id={id}>
      {(aria) => (
        <select className={cx("af-select", className)} {...aria} {...rest}>
          {children}
        </select>
      )}
    </FieldShell>
  );
}

/* Empty state, skeleton, fixture label, identity ------------------------------------------ */

export function EmptyState({
  icon,
  title,
  children,
  actions,
  headingLevel = 2,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  headingLevel?: 1 | 2 | 3;
}) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className="af-empty">
      {icon ? (
        <span className="af-empty-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <Heading className="af-empty-title">{title}</Heading>
      {children ? <p className="af-empty-body">{children}</p> : null}
      {actions ? (
        <div
          style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", justifyContent: "center" }}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/** A loading placeholder. Decorative: pair a group of them with an accessible busy region. */
export function Skeleton({ width, height }: { width?: string | number; height?: string | number }) {
  return <span className="af-skeleton" aria-hidden="true" style={{ width, height }} />;
}

/** The mandatory label for any screen or control that runs on synthetic data (design section 1). */
export function FixtureLabel({ children = "Isolated fixture preview" }: { children?: ReactNode }) {
  return (
    <span className="af-fixture-label">
      <FlaskIcon size={13} />
      {children}
    </span>
  );
}

export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span className="af-avatar" data-size={size} aria-hidden="true">
      {initials}
    </span>
  );
}

export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="af-sr-only">{children}</span>;
}

/* Table ----------------------------------------------------------------------------------- */

/**
 * A scrollable table region. The region is keyboard-focusable so a keyboard user can scroll it, and
 * it needs an accessible name (the caption is hidden visually but read by assistive technology).
 */
export function DataTable({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="af-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="af-table">
        <caption className="af-sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}
