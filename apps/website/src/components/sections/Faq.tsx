import { Plus } from "lucide-react";
import type { FaqItem } from "@/content/faq";

/** Native disclosure widgets: keyboard and screen-reader support without extra script. */
export function Faq({ items }: { items: FaqItem[] }) {
  return (
    <div className="divide-y divide-line border-y border-line">
      {items.map((item) => (
        <details key={item.q} className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-left text-[15px] font-medium text-fg [&::-webkit-details-marker]:hidden">
            {item.q}
            <Plus
              aria-hidden="true"
              className="size-4 shrink-0 text-muted transition-transform duration-300 group-open:rotate-45"
              strokeWidth={1.8}
            />
          </summary>
          <p className="max-w-3xl pb-6 text-[15px] leading-relaxed text-muted">{item.a}</p>
        </details>
      ))}
    </div>
  );
}
