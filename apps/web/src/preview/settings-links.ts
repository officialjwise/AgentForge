import { sameScreenSettingsLocation } from "@/lib/settings-sections";
import { matchOrgRoute } from "./routes";
import { LEGACY_ACCOUNT_LOCATIONS, legacyOrgLocation } from "./settings-nav";

/**
 * The preview's rule for links inside the workspace: a former account or settings page, or a link to
 * this screen with `?settings=`, opens the Settings dialog in place. Null means an ordinary page.
 */
export function linkSettingsLocation(
  url: URL,
  currentPath: string,
  orgSlug: string,
): string | null {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] === "account" && segments.length === 2)
    return LEGACY_ACCOUNT_LOCATIONS[segments[1]!] ?? null;
  const sameScreen = sameScreenSettingsLocation(url, currentPath);
  if (sameScreen !== null) return sameScreen;
  if (segments[0] !== orgSlug) return null;
  const match = matchOrgRoute(segments.slice(1));
  return match ? legacyOrgLocation(match) : null;
}
