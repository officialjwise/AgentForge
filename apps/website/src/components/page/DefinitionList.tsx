import type { ReactNode } from "react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { Availability } from "@/content/types";

export interface DefinitionItem {
  term: string;
  detail: ReactNode;
  meta?: string;
  status?: Availability;
}

/** Hairline list of term/detail pairs, used for capabilities, roles and contract fields. */
export function DefinitionList({ items }: { items: DefinitionItem[] }) {
  return (
    <dl className="divide-y divide-line border-y border-line">
      {items.map((item) => (
        <div
          key={item.term}
          className="grid gap-2 py-5 sm:grid-cols-[minmax(0,0.42fr)_minmax(0,1fr)] sm:gap-8"
        >
          <dt>
            <span className="block text-[15px] font-medium text-fg">{item.term}</span>
            {item.meta ? (
              <span className="mt-1 block font-mono text-[11.5px] text-subtle">{item.meta}</span>
            ) : null}
            {item.status ? <StatusBadge status={item.status} className="mt-2" /> : null}
          </dt>
          <dd className="text-[15px] leading-relaxed text-muted">{item.detail}</dd>
        </div>
      ))}
    </dl>
  );
}
