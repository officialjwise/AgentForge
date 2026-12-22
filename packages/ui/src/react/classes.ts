export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "md" | "sm";

/** Joins class names, skipping falsy values. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * Class and data attributes for a button-looking element. Use it on a link (`<Link {...buttonProps()}>`)
 * so navigation stays an anchor and an action stays a button.
 */
export function buttonProps(
  options: {
    variant?: ButtonVariant;
    size?: ButtonSize;
    iconOnly?: boolean;
    className?: string;
  } = {},
) {
  const { variant = "secondary", size = "md", iconOnly = false, className } = options;
  return {
    className: cx("af-btn", className),
    "data-variant": variant,
    "data-size": size,
    ...(iconOnly ? { "data-icon-only": "true" } : {}),
  } as const;
}
