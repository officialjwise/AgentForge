/**
 * The time zones a profile may name: IANA names, as the API expects (`time_zone`, "an IANA name").
 * They come from this browser's own list, with UTC first. A saved value the browser doesn't list is
 * kept as an option, so opening the form never changes it silently.
 */
export function timeZoneOptions(current: string | null): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  const out = ["UTC", ...zones.filter((z) => z !== "UTC")];
  if (current && !out.includes(current)) out.unshift(current);
  return out;
}
