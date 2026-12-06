import type { ReactNode } from "react";
import { Section, SectionHeading } from "@/components/ui/Section";

/** Heading on the left, content on the right. The workhorse layout for inner pages. */
export function SplitSection({
  id,
  eyebrow,
  title,
  lead,
  children,
  divider = true,
}: {
  id: string;
  eyebrow?: string;
  title: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  divider?: boolean;
}) {
  return (
    <Section labelledBy={id} divider={divider} containerSize="wide" className="py-16 sm:py-24">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <SectionHeading
            id={id}
            eyebrow={eyebrow}
            title={title}
            lead={lead}
            className="[&_h2]:text-[clamp(1.75rem,3vw,2.5rem)]"
          />
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </Section>
  );
}
