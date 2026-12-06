import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

interface ContainerProps {
  children: ReactNode;
  className?: string;
  size?: "default" | "wide" | "prose";
}

const widths = {
  default: "max-w-[var(--af-container)]",
  wide: "max-w-[var(--af-container-wide)]",
  prose: "max-w-[var(--af-container-prose)]",
};

export function Container({ children, className, size = "default" }: ContainerProps) {
  return (
    <div className={cn("mx-auto w-full px-5 sm:px-8", widths[size], className)}>{children}</div>
  );
}
