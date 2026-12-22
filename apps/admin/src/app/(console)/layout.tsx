import { Suspense, type ReactNode } from "react";
import { ConsoleRoot } from "@/components/shell/ConsoleRoot";

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ConsoleRoot>{children}</ConsoleRoot>
    </Suspense>
  );
}
