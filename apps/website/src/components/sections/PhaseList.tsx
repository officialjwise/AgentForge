import { StatusBadge } from "@/components/ui/StatusBadge";
import { phases } from "@/content/roadmap";
import { cn } from "@/lib/cn";

/** Honest delivery status. Only Phase 0A has a working artifact. */
export function PhaseList({ limit, className }: { limit?: number; className?: string }) {
  const items = limit ? phases.slice(0, limit) : phases;
  return (
    <ol
      className={cn(
        "divide-y divide-line overflow-hidden rounded-2xl border border-line",
        className,
      )}
    >
      {items.map((p) => (
        <li
          key={p.id}
          className="grid items-center gap-x-5 gap-y-1.5 bg-surface-1/40 px-5 py-4 sm:grid-cols-[64px_1fr_auto]"
        >
          <span className="font-mono text-[12px] text-subtle">Phase {p.id}</span>
          <span>
            <span className="block text-[14.5px] font-medium text-fg">{p.name}</span>
            <span className="block text-[13.5px] text-muted">{p.summary}</span>
          </span>
          <StatusBadge
            status={p.status}
            label={p.statusLabel}
            className="justify-self-start sm:justify-self-end"
          />
        </li>
      ))}
    </ol>
  );
}
