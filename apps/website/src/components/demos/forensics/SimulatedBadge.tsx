import { cn } from "@/lib/cn";

/**
 * Marks data that is invented for a concept preview, in addition to the PreviewLabel on the
 * surrounding demo. Used wherever a view looks like telemetry or evidence.
 */
export function SimulatedBadge({ text, className }: { text: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-dashed border-ember/60 px-2 py-0.5 font-mono text-[11px] tracking-wide text-ember uppercase",
        className,
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-ember" />
      {text}
    </span>
  );
}
