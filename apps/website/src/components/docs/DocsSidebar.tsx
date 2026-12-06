"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

interface Item {
  slug: string;
  title: string;
  group: string;
}

export function DocsSidebar({ items }: { items: Item[] }) {
  const pathname = usePathname();
  const groups = Array.from(new Set(items.map((i) => i.group)));
  return (
    <nav aria-label="Documentation" className="text-sm">
      <Link
        href="/docs"
        aria-current={pathname === "/docs" ? "page" : undefined}
        className="mb-6 block font-medium text-fg hover:text-accent aria-[current=page]:text-accent"
      >
        Documentation home
      </Link>
      {groups.map((g) => (
        <div key={g} className="mb-6">
          <p className="text-eyebrow mb-2">{g}</p>
          <ul className="space-y-0.5 border-l border-line">
            {items
              .filter((i) => i.group === g)
              .map((i) => {
                const href = `/docs/${i.slug}`;
                const active = pathname === href;
                return (
                  <li key={i.slug}>
                    <Link
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "-ml-px block border-l py-1.5 pl-4 transition-colors",
                        active
                          ? "border-accent text-fg"
                          : "border-transparent text-muted hover:border-line-strong hover:text-fg",
                      )}
                    >
                      {i.title}
                    </Link>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
