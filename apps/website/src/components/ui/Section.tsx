import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Container } from "./Container";

interface SectionProps {
  id?: string;
  children: ReactNode;
  className?: string;
  /** Adds the top hairline divider that separates editorial sections. */
  divider?: boolean;
  containerSize?: "default" | "wide" | "prose";
  labelledBy?: string;
}

export function Section({
  id,
  children,
  className,
  divider,
  containerSize,
  labelledBy,
}: SectionProps) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={cn("relative py-20 sm:py-28", divider && "border-t border-line", className)}
    >
      <Container size={containerSize}>{children}</Container>
    </section>
  );
}

interface SectionHeadingProps {
  id?: string;
  eyebrow?: string;
  title: ReactNode;
  lead?: ReactNode;
  align?: "left" | "center";
  className?: string;
  as?: "h1" | "h2";
}

export function SectionHeading({
  id,
  eyebrow,
  title,
  lead,
  align = "left",
  className,
  as: Tag = "h2",
}: SectionHeadingProps) {
  return (
    <div
      data-reveal={Tag === "h2" ? "" : undefined}
      className={cn("max-w-3xl", align === "center" && "mx-auto text-center", className)}
    >
      {eyebrow ? <p className="text-eyebrow mb-4">{eyebrow}</p> : null}
      <Tag id={id} className="text-headline text-fg">
        {title}
      </Tag>
      {lead ? <p className="mt-5 text-lg leading-relaxed text-muted">{lead}</p> : null}
    </div>
  );
}
