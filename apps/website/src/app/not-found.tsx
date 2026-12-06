import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <Container size="default" className="py-28 text-center sm:py-36">
      <p className="text-eyebrow">404</p>
      <h1 id="page-title" className="text-headline mt-4 text-fg">
        This page does not exist.
      </h1>
      <p className="mx-auto mt-5 max-w-md text-lg leading-relaxed text-muted">
        It may be planned, or the link may be wrong. Nothing on this site is hidden behind a
        sign-in.
      </p>
      <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <ButtonLink href="/">Back to home</ButtonLink>
        <ButtonLink href="/docs" variant="secondary">
          Documentation
        </ButtonLink>
      </div>
    </Container>
  );
}
