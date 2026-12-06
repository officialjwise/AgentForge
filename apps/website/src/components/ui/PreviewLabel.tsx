import { previewDisclaimer, previewLabel, type PreviewKind } from "@/content/types";
import { cn } from "@/lib/cn";

interface PreviewLabelProps {
  kind: PreviewKind;
  className?: string;
  /** Show the one-line disclaimer next to the label. */
  withDisclaimer?: boolean;
  /** Set when the preview root points at this label with aria-describedby (FR-WEB-007). */
  id?: string;
}

/**
 * Props for the root element of a preview: a named group whose accessible description is its
 * visible PreviewLabel (FR-WEB-007). `data-preview-region` lets the e2e suite find every preview.
 */
export function previewRegionProps(name: string, labelId: string) {
  return {
    role: "group",
    "aria-label": name,
    "aria-describedby": labelId,
    "data-preview-region": "",
  } as const;
}

/** The mandatory label on every mock UI and demo. Rendered as visible text, not a tooltip. */
export function PreviewLabel({ kind, className, withDisclaimer = false, id }: PreviewLabelProps) {
  return (
    <p
      id={id}
      className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted", className)}
    >
      <span className="inline-flex items-center gap-1.5 rounded-md border border-ember/40 bg-ember-soft px-2 py-0.5 font-mono text-[11px] tracking-wide text-ember uppercase">
        <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3">
          <path
            d="M6 1.2 7.1 4.9 10.8 6 7.1 7.1 6 10.8 4.9 7.1 1.2 6 4.9 4.9Z"
            fill="currentColor"
          />
        </svg>
        {previewLabel[kind]}
      </span>
      {withDisclaimer ? <span>{previewDisclaimer[kind]}</span> : null}
    </p>
  );
}
