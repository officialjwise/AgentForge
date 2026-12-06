import { Check } from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { plans } from "@/content/pricing";
import { cn } from "@/lib/cn";

export function PricingCards({ headingLevel = "h3" }: { headingLevel?: "h2" | "h3" }) {
  const Heading = headingLevel;
  return (
    <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {plans.map((plan) => (
        <li
          key={plan.id}
          className={cn(
            "spotlight relative flex flex-col rounded-2xl border p-6",
            plan.emphasis
              ? "border-accent-line bg-accent-soft/40 shadow-md"
              : "border-line bg-surface-1/50",
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <Heading className="text-lg font-medium text-fg">{plan.name}</Heading>
            <StatusBadge status={plan.status} />
          </div>
          <p className="mt-2 min-h-[44px] text-sm leading-snug text-muted">{plan.audience}</p>
          <p className="mt-6 border-y border-line py-4 font-mono text-[13px] text-fg">
            {plan.priceNote}
          </p>
          <ul className="mt-5 flex-1 space-y-2.5">
            {plan.highlights.map((h) => (
              <li key={h} className="flex gap-2.5 text-sm text-fg/90">
                <Check
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-accent"
                  strokeWidth={2}
                />
                {h}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
