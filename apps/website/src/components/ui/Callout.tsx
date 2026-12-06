import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type Tone = "neutral" | "accent" | "warning";

const tones: Record<Tone, string> = {
  neutral: "border-line bg-surface-1",
  accent: "border-accent-line bg-accent-soft",
  warning: "border-warning/40 bg-warning-soft",
};

interface CalloutProps {
  title?: string;
  children: ReactNode;
  tone?: Tone;
  className?: string;
}

export function Callout({ title, children, tone = "neutral", className }: CalloutProps) {
  return (
    <div className={cn("rounded-xl border p-5 text-sm leading-relaxed", tones[tone], className)}>
      {title ? <p className="mb-1.5 font-medium text-fg">{title}</p> : null}
      <div className="text-muted [&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2">
        {children}
      </div>
    </div>
  );
}
