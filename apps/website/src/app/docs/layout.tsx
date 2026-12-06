import type { ReactNode } from "react";
import { DocsSidebar } from "@/components/docs/DocsSidebar";
import { Container } from "@/components/ui/Container";
import { docs } from "@/content/docs";

export default function DocsLayout({ children }: { children: ReactNode }) {
  const items = docs.map((d) => ({ slug: d.slug, title: d.title, group: d.group }));
  return (
    <Container size="wide" className="py-12 sm:py-16">
      <div className="grid gap-10 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-14">
        {/* Below 1024 px the sidebar collapses into a disclosure above the page. */}
        <details className="panel -mb-4 lg:hidden">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-fg">
            Documentation pages
          </summary>
          <div className="border-t border-line px-4 pt-4">
            <DocsSidebar items={items} />
          </div>
        </details>
        <aside className="hidden lg:block">
          <div className="sticky top-24">
            <DocsSidebar items={items} />
          </div>
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </Container>
  );
}
