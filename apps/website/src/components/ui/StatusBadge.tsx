import { availabilityLabel, type Availability } from "@/content/types";
import { cn } from "@/lib/cn";

const styles: Record<Availability, string> = {
  planned: "border-line-strong text-muted",
  "in-development": "border-accent-line text-accent bg-accent-soft",
  available: "border-success/40 text-success bg-success-soft",
};

const dots: Record<Availability, string> = {
  planned: "bg-subtle",
  "in-development": "bg-accent animate-pulse-dot",
  available: "bg-success",
};

interface StatusBadgeProps {
  status: Availability;
  className?: string;
  label?: string;
}

/** Availability label. Every capability on the site renders one of these. */
export function StatusBadge({ status, className, label }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] tracking-wide uppercase",
        styles[status],
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", dots[status])} />
      {label ?? availabilityLabel[status]}
    </span>
  );
}
