"use client";

import Link from "next/link";
import { Container } from "@/components/ui/Container";

/**
 * Shown if a page fails to render in the browser. It reports nothing anywhere: there is no
 * error tracking on this site.
 */
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Container className="py-32 text-center">
      <p className="text-eyebrow">Something went wrong</p>
      <h1 className="text-headline mt-4 text-fg">This page could not be displayed.</h1>
      <p className="mx-auto mt-4 max-w-xl text-lg leading-relaxed text-muted">
        Nothing was sent anywhere; this site has no error tracking. You can try again or go back to
        the home page.
      </p>
      <div className="mt-10 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-10 items-center rounded-full bg-inverse px-5 text-sm font-medium text-on-inverse transition-opacity hover:opacity-90"
        >
          Try again
        </button>
        <Link
          href="/"
          className="inline-flex h-10 items-center rounded-full border border-line-strong px-5 text-sm font-medium text-fg transition-colors hover:bg-surface-2"
        >
          Home
        </Link>
      </div>
    </Container>
  );
}
