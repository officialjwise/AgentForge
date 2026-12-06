import { cn } from "@/lib/cn";

interface MarkProps {
  className?: string;
  title?: string;
}

/** AgentForge mark. Mirrors packages/ui/src/brand/mark.svg (glyph in currentColor, accent node). */
export function Mark({ className, title }: MarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path fill="currentColor" d="M13.4 4h5.2l9.4 24h-5.4L16 10.6 9.4 28H4z" />
      <rect x="13.75" y="18.25" width="4.5" height="4.5" rx="1.1" className="fill-accent" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-fg", className)}>
      <Mark className="size-[22px]" />
      <span className="text-[17px] font-semibold tracking-[-0.025em]">AgentForge</span>
    </span>
  );
}
