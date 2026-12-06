import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "accent";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium transition-[background-color,color,border-color,box-shadow,transform] duration-200 ease-out-expo focus-visible:outline-2 focus-visible:outline-offset-2 active:translate-y-px";

const variants: Record<Variant, string> = {
  primary: "bg-inverse text-on-inverse hover:opacity-90 shadow-sm",
  secondary:
    "border border-line-strong bg-surface-1/60 text-fg hover:bg-surface-2 hover:border-line-strong backdrop-blur",
  ghost: "text-muted hover:text-fg hover:bg-surface-2",
  accent: "bg-accent text-on-accent hover:bg-accent-strong",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3.5 text-[13px]",
  md: "h-10 px-5 text-sm",
  lg: "h-12 px-6 text-[15px]",
};

export function buttonClasses(variant: Variant = "primary", size: Size = "md", className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

interface ButtonLinkProps extends Omit<ComponentProps<typeof Link>, "className"> {
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
}

export function ButtonLink({ variant, size, className, children, ...props }: ButtonLinkProps) {
  return (
    <Link className={buttonClasses(variant, size, className)} {...props}>
      {children}
    </Link>
  );
}
