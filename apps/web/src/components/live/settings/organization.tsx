"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Membership } from "@/api/account";

const OrganizationContext = createContext<Membership | null>(null);

/** The organization the Settings dialog sits in: the person's membership, as the API returned it. */
export function LiveOrganizationProvider({
  membership,
  children,
}: {
  membership: Membership;
  children: ReactNode;
}) {
  return <OrganizationContext.Provider value={membership}>{children}</OrganizationContext.Provider>;
}

/** The organization whose page the Settings dialog is open over, or null outside one. */
export function useCurrentLiveOrganization(): Membership | null {
  return useContext(OrganizationContext);
}

/** The membership of an organization panel. Only rendered inside an organization. */
export function useLiveOrganization(): Membership {
  const membership = useContext(OrganizationContext);
  if (!membership) throw new Error("An organization panel needs LiveOrganizationProvider.");
  return membership;
}
