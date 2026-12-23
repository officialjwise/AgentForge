import Link from "next/link";
import { EmptyState, buttonProps } from "@agentforge/ui/react";

export default function NotFound() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto grid min-h-dvh max-w-xl place-items-center p-6 outline-none"
    >
      <EmptyState
        headingLevel={1}
        title="This page doesn't exist"
        actions={
          <Link
            href="/"
            {...buttonProps({ variant: "primary" })}
            style={{ color: "var(--af-color-on-accent)" }}
          >
            Go to home
          </Link>
        }
      >
        The link may be old or mistyped. Nothing was lost.
      </EmptyState>
    </main>
  );
}
