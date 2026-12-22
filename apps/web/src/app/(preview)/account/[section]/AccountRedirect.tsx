"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { usePreviewState } from "@/preview/store";
import { withSettings } from "@/preview/settings-nav";

/** Opens the Settings dialog at `location` over Home of the last organization (the account has no page of its own). */
export function AccountRedirect({ location }: { location: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const { session } = usePreviewState();
  useEffect(() => {
    const kept = new URLSearchParams();
    for (const k of ["as", "state"]) {
      const v = search.get(k);
      if (v) kept.set(k, v);
    }
    router.replace(withSettings(`/${session.lastOrgSlug}`, kept.toString(), location));
  }, [router, search, session.lastOrgSlug, location]);
  return (
    <p className="af-sr-only" role="status">
      Opening settings…
    </p>
  );
}
