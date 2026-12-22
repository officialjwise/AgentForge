import type { ReactNode } from "react";
import { PreviewProvider } from "@/preview/store";

/** Preview-only layout: one in-memory synthetic world per tab. Excluded from integrated builds (next.config.ts). */
export default function PreviewLayout({ children }: { children: ReactNode }) {
  return <PreviewProvider>{children}</PreviewProvider>;
}
