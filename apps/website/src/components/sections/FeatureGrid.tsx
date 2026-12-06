import type { LucideIcon } from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { Availability } from "@/content/types";
import { cn } from "@/lib/cn";

export interface Feature {
  icon: LucideIcon;
  title: string;
  body: string;
  status?: Availability;
}

/** Hairline-divided feature grid. Deliberately not a grid of floating cards. */
export function FeatureGrid({
  features,
  columns = 3,
  className,
}: {
  features: Feature[];
  columns?: 2 | 3;
  className?: string;
}) {
  return (
    <ul
      className={cn(
        "grid overflow-hidden rounded-2xl border border-line bg-line [gap:1px] sm:grid-cols-2",
        columns === 3 && "lg:grid-cols-3",
        className,
      )}
    >
      {features.map((f) => {
        const Icon = f.icon;
        return (
          <li key={f.title} className="spotlight group flex flex-col bg-bg p-6 sm:p-7">
            <div className="flex items-center justify-between gap-3">
              <Icon
                aria-hidden="true"
                className="size-5 text-accent transition-transform duration-300 ease-out-expo group-hover:-translate-y-0.5 group-hover:scale-110"
                strokeWidth={1.6}
              />
              {f.status ? <StatusBadge status={f.status} /> : null}
            </div>
            <h3 className="mt-5 text-[15px] font-medium text-fg">{f.title}</h3>
            <p className="mt-2 text-[14px] leading-relaxed text-muted">{f.body}</p>
          </li>
        );
      })}
    </ul>
  );
}
