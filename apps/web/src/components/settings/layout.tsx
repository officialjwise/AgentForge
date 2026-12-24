import { UserRound } from "lucide-react";
import type { ReactNode } from "react";

/**
 * The Settings dialog's layout pieces that hold no data: shared by the preview's panels and the live
 * app's. Nothing here may import from `src/preview`, `src/fixtures` or `src/data/preview`.
 */

/** One titled group of rows inside a settings section. Its id is the anchor search jumps to. */
export function SettingsGroup({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className="sd-group"
      aria-labelledby={`section-${id}-title`}
      id={`section-${id}`}
      tabIndex={-1}
    >
      <div className="sd-group-head">
        <div className="min-w-0">
          <h4 id={`section-${id}-title`} className="sd-group-title">
            {title}
          </h4>
          {description ? <p className="sd-group-description">{description}</p> : null}
        </div>
        {actions ? <div className="sd-group-actions">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** The scope line of a personal section: a change here affects only the person. */
export function PersonalScopeLine() {
  return (
    <p className="sd-scope">
      <UserRound size={14} aria-hidden="true" /> Only you. These choices follow your account in
      every organization.
    </p>
  );
}

/** A flat settings row: label and explanation on the left, the control on the right. */
export function Row({
  id,
  label,
  labelFor,
  hint,
  status,
  details,
  error,
  children,
}: {
  id?: string;
  label: ReactNode;
  labelFor?: string;
  hint?: ReactNode;
  status?: ReactNode;
  details?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="sd-row" id={id}>
      <div className="sd-row-text">
        {labelFor ? (
          <label htmlFor={labelFor} className="sd-row-label">
            {label}
          </label>
        ) : (
          <span className="sd-row-label">{label}</span>
        )}
        {hint ? <p className="sd-row-hint">{hint}</p> : null}
        {status ? <p className="sd-row-status">{status}</p> : null}
        {error ? (
          <p className="af-error" role="alert">
            {error}
          </p>
        ) : null}
        {details}
      </div>
      <div className="sd-row-control">{children}</div>
    </div>
  );
}
