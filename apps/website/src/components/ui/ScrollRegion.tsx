import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

interface ScrollRegionProps {
  /** Accessible name for the region, read by screen readers when it receives focus. */
  label: string;
  className?: string;
  children: ReactNode;
}

/**
 * Wrapper for content that can scroll horizontally on narrow screens (wide tables). It is
 * focusable and named so keyboard users can scroll it with the arrow keys (WCAG 2.1.1, axe rule
 * scrollable-region-focusable). The global :focus-visible style draws the focus ring.
 */
export function ScrollRegion({ label, className, children }: ScrollRegionProps) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={cn("overflow-x-auto", className)}>
      {children}
    </div>
  );
}
