// A short label for the list of sessions. Only words from these tables come out, whatever the
// header contains. The order matters: Edge also claims to be Chrome, and Chrome to be Safari.
const browsers = [
  ["Edg", "Edge"],
  ["OPR/", "Opera"],
  ["SamsungBrowser/", "Samsung Internet"],
  ["Firefox/", "Firefox"],
  ["FxiOS/", "Firefox"],
  ["CriOS/", "Chrome"],
  ["Chrome/", "Chrome"],
  ["Safari/", "Safari"],
] as const;
const systems = [
  ["iPhone", "iPhone"],
  ["iPad", "iPad"],
  ["Android", "Android"],
  ["CrOS", "ChromeOS"],
  ["Windows", "Windows"],
  ["Mac OS X", "macOS"],
  ["Linux", "Linux"],
] as const;
const find = (table: readonly (readonly [string, string])[], agent: string) =>
  table.find(([mark]) => agent.includes(mark))?.[1];
export function device(agent: string | undefined) {
  if (!agent || agent.length > 1000) return null;
  const browser = find(browsers, agent),
    system = find(systems, agent);
  return browser && system ? browser + " on " + system : (browser ?? system ?? null);
}
