import { CircleSlash } from "lucide-react";
import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui/Button";

/**
 * The honest replacement for a form or account flow that does not exist yet. It never collects
 * input and never pretends a submission succeeded.
 */
export function UnavailablePanel({
  title,
  children,
  links,
}: {
  title: string;
  children: ReactNode;
  links: Array<{ href: string; label: string }>;
}) {
  return (
    <div className="panel p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line-strong bg-surface-2 text-muted">
          <CircleSlash aria-hidden="true" className="size-5" strokeWidth={1.6} />
        </span>
        <div>
          <h2 className="text-xl text-fg">{title}</h2>
          <div className="mt-2 space-y-3 leading-relaxed text-muted">{children}</div>
          <div className="mt-6 flex flex-wrap gap-3">
            {links.map((l, i) => (
              <ButtonLink key={l.href} href={l.href} variant={i === 0 ? "primary" : "secondary"}>
                {l.label}
              </ButtonLink>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
