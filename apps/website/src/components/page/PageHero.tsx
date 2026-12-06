import type { ReactNode } from "react";
import { Container } from "@/components/ui/Container";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { Availability } from "@/content/types";
import { cn } from "@/lib/cn";

interface PageHeroProps {
  eyebrow: string;
  title: ReactNode;
  lead: ReactNode;
  status?: Availability;
  statusLabel?: string;
  children?: ReactNode;
  align?: "left" | "center";
  size?: "default" | "wide";
}

/** Inner-page hero. Every product page states its availability next to the title. */
export function PageHero({
  eyebrow,
  title,
  lead,
  status,
  statusLabel,
  children,
  align = "left",
  size = "wide",
}: PageHeroProps) {
  const centered = align === "center";
  return (
    <section
      aria-labelledby="page-title"
      className="relative overflow-hidden pt-16 pb-14 sm:pt-24 sm:pb-20"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="bg-dots mask-radial absolute inset-0 opacity-40" />
        <div
          className={cn(
            "absolute top-[-300px] h-[520px] w-[860px] rounded-full bg-accent/[0.10] blur-[120px]",
            centered ? "left-1/2 -translate-x-1/2" : "left-[-200px]",
          )}
        />
      </div>
      <Container size={size} className={cn(centered && "text-center")}>
        <div className={cn("flex flex-wrap items-center gap-3", centered && "justify-center")}>
          <p className="text-eyebrow">{eyebrow}</p>
          {status ? <StatusBadge status={status} label={statusLabel} /> : null}
        </div>
        <h1
          id="page-title"
          className={cn(
            "text-display mt-5 max-w-4xl animate-fade-up text-fg",
            centered && "mx-auto",
          )}
        >
          {title}
        </h1>
        <p
          className={cn(
            "mt-6 max-w-2xl animate-fade-up text-lg leading-relaxed text-muted [animation-delay:100ms] sm:text-xl",
            centered && "mx-auto",
          )}
        >
          {lead}
        </p>
        {children ? (
          <div
            className={cn(
              "mt-9 animate-fade-up [animation-delay:180ms]",
              centered && "flex justify-center",
            )}
          >
            {children}
          </div>
        ) : null}
      </Container>
    </section>
  );
}
