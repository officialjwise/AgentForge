/**
 * How a sign-in is named on the Sessions list: the device as the server describes it, then any other
 * AgentForge app that signed in through it. Shared by the preview and the live app.
 */

export interface SessionNaming {
  clients: readonly string[];
  device: string | null;
}

/**
 * 3B sends client identifiers, not labels. The browser application is left out because `device`
 * already names the browser; an identifier this screen doesn't know (a later extension or IDE)
 * reads "Another AgentForge app" rather than breaking.
 */
export function clientLabel(id: string): string | null {
  if (id === "forge-web") return null;
  if (id === "forge-cli") return "Forge CLI";
  return "Another AgentForge app";
}

/** A session in words: the device as the server names it, then any other app signed in through it. */
export function sessionLabel(s: SessionNaming): string {
  const apps = [...new Set(s.clients.map(clientLabel).filter((l): l is string => l !== null))];
  const device = s.device ?? "Unknown device";
  return apps.length
    ? `${device} · with ${new Intl.ListFormat("en", { type: "conjunction" }).format(apps)}`
    : device;
}
