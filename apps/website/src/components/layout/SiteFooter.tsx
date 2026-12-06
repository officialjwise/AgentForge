import Link from "next/link";
import { Mark, Wordmark } from "@/components/brand/Logo";
import { Container } from "@/components/ui/Container";
import { footerNav } from "@/content/routes";
import { site } from "@/lib/site";
import { ThemeSelect } from "./ThemeToggle";

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-line bg-bg-raised">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 left-1/2 h-80 w-[900px] -translate-x-1/2 rounded-full bg-accent/[0.06] blur-[100px]"
      />
      <Container size="wide" className="relative pt-16 pb-10">
        <div className="grid gap-10 border-b border-line pb-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div className="max-w-md">
            <Link href="/" aria-label="AgentForge home" className="inline-block rounded-md">
              <Wordmark />
            </Link>
            <p className="mt-4 text-[15px] leading-relaxed text-muted">
              Governed AI software engineering, from idea to production, with evidence you can
              verify. In development by {site.owner}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-xs text-muted">
              <span
                aria-hidden="true"
                className="size-1.5 animate-pulse-dot rounded-full bg-accent"
              />
              Private preview. Not a product launch.
            </span>
            <Link
              href="/status"
              className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-xs text-muted transition-colors hover:border-line-strong hover:text-fg"
            >
              <span aria-hidden="true" className="size-1.5 rounded-full bg-subtle" />
              No monitored services yet
            </Link>
          </div>
        </div>

        <nav
          aria-label="Footer"
          className="grid grid-cols-2 gap-x-6 gap-y-10 pt-12 sm:grid-cols-4 lg:grid-cols-8"
        >
          {footerNav.map((group, i) => (
            <div key={group.label}>
              <p id={`footer-group-${i}`} className="text-[12.5px] font-medium text-fg">
                {group.label}
              </p>
              <ul aria-labelledby={`footer-group-${i}`} className="mt-3.5 space-y-2">
                {group.links.map((link) => (
                  <li key={`${group.label}-${link.href}-${link.label}`}>
                    <Link
                      href={link.href}
                      // About 70 footer links would otherwise prefetch as the footer scrolls into
                      // view (measured in docs/design/performance-budget.md). In the App Router this
                      // also skips hover prefetch; the static pages are small and load quickly.
                      prefetch={false}
                      className="group inline-flex items-center text-[13px] text-muted transition-colors hover:text-fg"
                    >
                      <span className="bg-gradient-to-r from-current to-current bg-[length:0%_1px] bg-left-bottom bg-no-repeat transition-[background-size] duration-300 group-hover:bg-[length:100%_1px]">
                        {link.label}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        {site.social.length > 0 ? (
          <ul aria-label="Social accounts" className="mt-12 flex flex-wrap gap-4">
            {site.social.map((s) => (
              <li key={s.href}>
                <a href={s.href} rel="me noopener" className="text-[13px] text-muted hover:text-fg">
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-14 flex flex-col gap-6 border-t border-line pt-8 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1.5 text-xs leading-relaxed text-subtle">
            <p>
              © 2026 {site.owner}. All rights reserved. AgentForge is proprietary software in
              development.
            </p>
            <p>
              Capabilities described on this site are planned unless explicitly marked otherwise.
              Product visuals are labeled concept previews or illustrative demos.
            </p>
          </div>
          <ThemeSelect />
        </div>
      </Container>

      {/* Oversized wordmark that fades into the page edge. Decorative only. */}
      <div aria-hidden="true" className="relative mx-auto -mb-[3vw] max-w-[1400px] select-none">
        <div className="flex items-center justify-center gap-[2vw] px-6 text-[clamp(64px,15vw,220px)] leading-none font-semibold tracking-[-0.06em] text-transparent [mask-image:linear-gradient(180deg,#000_10%,transparent_85%)]">
          <Mark className="size-[0.72em] shrink-0 text-line-strong opacity-70 [&_rect]:opacity-40" />
          <span className="bg-gradient-to-b from-[color-mix(in_oklab,var(--af-color-text)_16%,transparent)] to-transparent bg-clip-text">
            AgentForge
          </span>
        </div>
      </div>
    </footer>
  );
}
